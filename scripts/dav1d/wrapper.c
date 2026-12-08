#include <errno.h>
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <dav1d/dav1d.h>

/*
 * KKPicture layout on wasm32 (all offsets in bytes):
 *   0  double pts_us
 *   8  int32 width
 *  12  int32 height
 *  16  int32 bpc
 *  20  int32 layout (DAV1D_PIXEL_LAYOUT_*)
 *  24  int32 color_primaries
 *  28  int32 transfer
 *  32  int32 matrix
 *  36  int32 full_range
 *  40  uintptr y (wasm memory offset)
 *  44  uintptr u (wasm memory offset)
 *  48  uintptr v (wasm memory offset)
 *  52  int32 stride_y (bytes)
 *  56  int32 stride_uv (bytes)
 *  60  uint32 reserved alignment padding
 *  64  Dav1dPicture pic (opaque; keep last)
 * JavaScript can read the first 60 bytes with a DataView using little-endian
 * getters. Plane pointers are wasm linear-memory offsets and remain valid
 * until kk_dav1d_release_picture() is called for this KKPicture.
 */
typedef struct KKPicture {
	double pts_us;
	int32_t width;
	int32_t height;
	int32_t bpc;
	int32_t layout;
	int32_t color_primaries;
	int32_t transfer;
	int32_t matrix;
	int32_t full_range;
	uintptr_t y;
	uintptr_t u;
	uintptr_t v;
	int32_t stride_y;
	int32_t stride_uv;
	uint32_t reserved_alignment;
	Dav1dPicture pic;
} KKPicture;

_Static_assert(sizeof(uintptr_t) == 4, "KKPicture layout is fixed for wasm32");
_Static_assert(offsetof(KKPicture, pts_us) == 0, "KKPicture pts_us offset");
_Static_assert(offsetof(KKPicture, width) == 8, "KKPicture width offset");
_Static_assert(offsetof(KKPicture, height) == 12, "KKPicture height offset");
_Static_assert(offsetof(KKPicture, bpc) == 16, "KKPicture bpc offset");
_Static_assert(offsetof(KKPicture, layout) == 20, "KKPicture layout offset");
_Static_assert(offsetof(KKPicture, color_primaries) == 24, "KKPicture color_primaries offset");
_Static_assert(offsetof(KKPicture, transfer) == 28, "KKPicture transfer offset");
_Static_assert(offsetof(KKPicture, matrix) == 32, "KKPicture matrix offset");
_Static_assert(offsetof(KKPicture, full_range) == 36, "KKPicture full_range offset");
_Static_assert(offsetof(KKPicture, y) == 40, "KKPicture y offset");
_Static_assert(offsetof(KKPicture, u) == 44, "KKPicture u offset");
_Static_assert(offsetof(KKPicture, v) == 48, "KKPicture v offset");
_Static_assert(offsetof(KKPicture, stride_y) == 52, "KKPicture stride_y offset");
_Static_assert(offsetof(KKPicture, stride_uv) == 56, "KKPicture stride_uv offset");
_Static_assert(offsetof(KKPicture, pic) == 64, "KKPicture pic offset");

typedef struct KKPendingData {
	Dav1dData data;
	struct KKPendingData *next;
} KKPendingData;

typedef struct KKContext {
	Dav1dContext *decoder;
	KKPendingData *pending_head;
	KKPendingData *pending_tail;
} KKContext;

static void kk_discard_pending(KKContext *ctx) {
	KKPendingData *node = ctx->pending_head;
	while (node) {
		KKPendingData *next = node->next;
		dav1d_data_unref(&node->data);
		free(node);
		node = next;
	}
	ctx->pending_head = NULL;
	ctx->pending_tail = NULL;
}

static int kk_try_send_pending(KKContext *ctx) {
	while (ctx->pending_head) {
		KKPendingData *node = ctx->pending_head;
		const int result = dav1d_send_data(ctx->decoder, &node->data);
		if (result == 0) {
			/* On success dav1d owns the data reference; only the queue node is ours. */
			ctx->pending_head = node->next;
			if (!ctx->pending_head) ctx->pending_tail = NULL;
			free(node);
			continue;
		}
		return result;
	}
	return 0;
}

uintptr_t kk_dav1d_open(int n_threads, int max_frame_delay) {
	KKContext *ctx = calloc(1, sizeof(*ctx));
	if (!ctx) return 0;

	Dav1dSettings settings;
	dav1d_default_settings(&settings);
	settings.n_threads = n_threads;
	settings.max_frame_delay = max_frame_delay;
	settings.apply_grain = 1;

	if (dav1d_open(&ctx->decoder, &settings) < 0) {
		free(ctx);
		return 0;
	}
	return (uintptr_t) ctx;
}

int kk_dav1d_send(uintptr_t handle, const uint8_t *data, size_t size, double pts_us) {
	KKContext *ctx = (KKContext *) handle;
	if (!ctx || !data || !size || size > SIZE_MAX / 2) return DAV1D_ERR(EINVAL);

	KKPendingData *node = calloc(1, sizeof(*node));
	if (!node) return DAV1D_ERR(ENOMEM);

	uint8_t *copy = dav1d_data_create(&node->data, size);
	if (!copy) {
		free(node);
		return DAV1D_ERR(ENOMEM);
	}
	memcpy(copy, data, size);
	node->data.m.timestamp = (int64_t) llround(pts_us);
	node->data.m.duration = 0;
	node->data.m.offset = -1;

	if (ctx->pending_tail)
		ctx->pending_tail->next = node;
	else
		ctx->pending_head = node;
	ctx->pending_tail = node;

	const int result = kk_try_send_pending(ctx);
	if (result == DAV1D_ERR(EAGAIN)) return result;
	if (result < 0) return result;
	return ctx->pending_head ? DAV1D_ERR(EAGAIN) : 0;
}

int kk_dav1d_get_picture(uintptr_t handle, KKPicture *out) {
	KKContext *ctx = (KKContext *) handle;
	if (!ctx || !out) return DAV1D_ERR(EINVAL);

	int pending_result = kk_try_send_pending(ctx);
	if (pending_result < 0 && pending_result != DAV1D_ERR(EAGAIN)) return pending_result;

	Dav1dPicture pic = { 0 };
	const int result = dav1d_get_picture(ctx->decoder, &pic);
	if (result < 0) return result;

	memset(out, 0, sizeof(*out));
	out->pts_us = pic.m.timestamp == INT64_MIN ? 0.0 : (double) pic.m.timestamp;
	out->width = pic.p.w;
	out->height = pic.p.h;
	out->bpc = pic.p.bpc;
	out->layout = pic.p.layout;
	out->color_primaries = pic.seq_hdr ? pic.seq_hdr->pri : DAV1D_COLOR_PRI_UNKNOWN;
	out->transfer = pic.seq_hdr ? pic.seq_hdr->trc : DAV1D_TRC_UNKNOWN;
	out->matrix = pic.seq_hdr ? pic.seq_hdr->mtrx : DAV1D_MC_UNKNOWN;
	out->full_range = pic.seq_hdr ? pic.seq_hdr->color_range : 0;
	out->y = (uintptr_t) pic.data[0];
	out->u = (uintptr_t) pic.data[1];
	out->v = (uintptr_t) pic.data[2];
	out->stride_y = (int32_t) pic.stride[0];
	out->stride_uv = (int32_t) pic.stride[1];
	out->pic = pic;

	/* A returned frame may have made room for a previously pending packet. */
	pending_result = kk_try_send_pending(ctx);
	(void) pending_result;
	return 0;
}

void kk_dav1d_release_picture(KKPicture *pic) {
	if (!pic) return;
	dav1d_picture_unref(&pic->pic);
	pic->pts_us = 0.0;
	pic->width = 0;
	pic->height = 0;
	pic->bpc = 0;
	pic->layout = 0;
	pic->color_primaries = 0;
	pic->transfer = 0;
	pic->matrix = 0;
	pic->full_range = 0;
	pic->y = 0;
	pic->u = 0;
	pic->v = 0;
	pic->stride_y = 0;
	pic->stride_uv = 0;
}

void kk_dav1d_flush(uintptr_t handle) {
	KKContext *ctx = (KKContext *) handle;
	if (!ctx) return;
	kk_discard_pending(ctx);
	dav1d_flush(ctx->decoder);
}

void kk_dav1d_close(uintptr_t handle) {
	KKContext *ctx = (KKContext *) handle;
	if (!ctx) return;
	kk_discard_pending(ctx);
	dav1d_close(&ctx->decoder);
	free(ctx);
}

const char *kk_dav1d_version(void) {
	return dav1d_version();
}

size_t kk_picture_struct_size(void) {
	return sizeof(KKPicture);
}
