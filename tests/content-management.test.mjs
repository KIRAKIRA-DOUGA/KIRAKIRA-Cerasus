// Run with: node --test tests/content-management.test.mjs
// Exercise the actual Vue setup handlers with in-memory state and API stubs.
// These are isolated regression tests, not browser or live-backend tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { setTimeout as delayMillisecond } from "node:timers/promises";
import vm from "node:vm";
import ts from "typescript";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));

/**
 * Load selected Vue setup handlers with explicit mocked bindings.
 * @param relativePath - Component path relative to the repository.
 * @param names - Setup declarations to exercise.
 * @param bindings - Dependencies provided to those declarations.
 * @returns The executable setup declarations.
 */
function loadHandlers(relativePath, names, bindings) {
	const source = fs.readFileSync(path.resolve(testDirectory, "..", relativePath), "utf8");
	const script = source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
	const sourceFile = ts.createSourceFile(relativePath, script, ts.ScriptTarget.Latest, true);
	const nodes = sourceFile.statements.filter((node) => {
		if (ts.isFunctionDeclaration(node)) return names.includes(node.name.text);
		return ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(sourceFile)));
	});
	assert.equal(nodes.length, names.length, "Every selected setup handler must exist");
	const printer = ts.createPrinter();
	const selected = nodes.map(node => printer.printNode(ts.EmitHint.Unspecified, node, sourceFile)).join("\n");
	const compiled = ts.transpileModule(selected, {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
	}).outputText;
	const context = { ...bindings, console: { info() {}, error() {} } };
	vm.runInNewContext(compiled + "\nglobalThis.handlers = {" + names.join(",") + "};", context);
	return context.handlers;
}

/**
 * Prepare an upload or edit handler without making network requests.
 * @param action - Submission handler name.
 * @param response - Result or exception returned by the fake API.
 * @param options - Optional behavior overrides for post-submit effects.
 * @returns Mutable state and the submission handler.
 */
function setupSubmission(action, response, options = {}) {
	const state = { requests: [], messages: [], navigations: [], emitted: [], confetti: 0 };
	const bindings = {
		props: action === "editVideo" ? { isEditing: true, kvid: 1 } : { isEditing: false, files: [{ name: "video.webm" }] },
		uploadComplete: { value: true },
		parts: { value: [{ key: "part-0", file: { name: "video.webm" }, title: "video.webm", state: "done", progress: 100, result: { assetId: "asset-1" }, existing: true }] },
		cosVideo: { value: false },
		descriptionEditor: { value: { validate: () => true } },
		isNetworkImage: { value: false }, BASE_THUMBNAIL_ID: "cover", tags: new Map(),
		isCommitButtonLoading: { value: false },
		...(action === "commitVideo"
			? {
					submittedVideoId: { value: undefined },
					emits: (...args) => state.emitted.push(args),
				}
			: {}),
		useSelfUserInfoStore: () => ({ userInfo: { uid: 7 } }),
		getCloudflareMpdVideoUrl: () => "https://example.com/video.mpd",
		initialPartsSnapshot: [],
		confirm: options.confirm ?? (() => true),
		api: { video: { [action]: async (request) => {
			state.requests.push(request);
			if (response instanceof Error) throw response;
			return response;
		} } },
		useToast: message => state.messages.push(message), t: key => key,
		delay: async () => assert.equal(bindings.isCommitButtonLoading.value, true),
		navigate: async url => state.navigations.push(url),
		showConfetti: () => {
			state.confetti++;
			if (options.confettiError) throw options.confettiError;
		},
	};
	for (const name of ["title", "description", "category", "thumbnailUrl", "copyright", "originalAuthor", "originalLink"])
		bindings[name] = { value: "example" };
	for (const name of ["pushToFeed", "ensureOriginal"])
		bindings[name] = { value: false };
	return { bindings, state, run: loadHandlers("components/UploadEditor.vue", [action], bindings)[action] };
}

for (const action of ["editVideo", "commitVideo"]) {
	for (const [scenario, response] of [
		["business failure", { success: false }],
		["network error", new Error("offline")],
		["missing response", undefined],
		["missing video ID", { success: true }],
	]) {
		test(`${action}: ${scenario} restores the button and shows an error`, async () => {
			const { bindings, state, run } = setupSubmission(action, response);
			await run();
			assert.equal(bindings.isCommitButtonLoading.value, false);
			assert.equal(state.requests.length, 1);
			assert.equal(state.messages.length, 1);
			assert.equal(state.navigations.length, 0);
		});
	}
	test(`${action}: success completes only once and releases the loading state`, async () => {
		const { bindings, state, run } = setupSubmission(action, { success: true, videoId: 1 });
		await run();
		assert.equal(bindings.isCommitButtonLoading.value, false);
		if (action === "editVideo") {
			assert.deepEqual(state.navigations, ["/contents-management/upload"]);
			assert.equal(state.messages.length, 0);
		}
		else {
			assert.deepEqual(state.navigations, []);
			assert.deepEqual(state.emitted, [["submitted", 1]]);
			assert.deepEqual(state.messages, ["toast.submitted_pending_review"]);
		}
	});
	test(`${action}: an in-flight submission cannot be duplicated`, async () => {
		const { bindings, state, run } = setupSubmission(action, { success: true, videoId: 1 });
		bindings.isCommitButtonLoading.value = true;
		await run();
		assert.equal(state.requests.length, 0);
	});
}

test("commitVideo: a post-submit effect failure does not show an error or allow a duplicate request", async () => {
	const { bindings, state, run } = setupSubmission("commitVideo", { success: true, videoId: 1 }, { confettiError: new Error("confetti unavailable") });
	await run();
	assert.equal(bindings.isCommitButtonLoading.value, false);
	assert.equal(bindings.submittedVideoId.value, 1);
	assert.equal(state.messages.includes("toast.upload_failed"), false);
	await run();
	assert.equal(state.requests.length, 1);
});

test("commitVideo: a request exception leaves retry available", async () => {
	const { bindings, state, run } = setupSubmission("commitVideo", new Error("offline"));
	await run();
	assert.equal(bindings.submittedVideoId.value, undefined);
	await run();
	assert.equal(state.requests.length, 2);
});

test("commitVideo sends uploaded parts and the COS default cover", async () => {
	const { bindings, state, run } = setupSubmission("commitVideo", { success: true, videoId: 1 });
	bindings.cosVideo.value = true;
	await run();
	assert.equal(state.requests[0].image, "default");
	assert.deepEqual(JSON.parse(JSON.stringify(state.requests[0].videoPart)), [{ id: 0, videoPartTitle: "video.webm", assetId: "asset-1" }]);
});

test("commitVideo builds videoPart in list order with trimmed titles and the file-name fallback", async () => {
	const { bindings, state, run } = setupSubmission("commitVideo", { success: true, videoId: 1 });
	bindings.parts.value = [
		{ key: "part-a", file: { name: "alpha.webm" }, title: "  Alpha  ", state: "done", progress: 100, result: { assetId: "asset-a" } },
		{ key: "part-b", file: { name: "bravo.webm" }, title: "", state: "done", progress: 100, result: { link: "https://example.com/b.mpd" } },
		{ key: "part-c", file: { name: "charlie.webm" }, title: "   ", state: "done", progress: 100, result: { assetId: "asset-c" } },
	];
	await run();
	assert.deepEqual(JSON.parse(JSON.stringify(state.requests[0].videoPart)), [
		{ id: 0, videoPartTitle: "Alpha", assetId: "asset-a" },
		{ id: 1, videoPartTitle: "bravo.webm", link: "https://example.com/b.mpd" },
		{ id: 2, videoPartTitle: "charlie.webm", assetId: "asset-c" },
	]);
});

test("arrayMoveItem moves an item to its target index", () => {
	const { arrayMoveItem } = loadHandlers("components/UploadEditor.vue", ["arrayMoveItem"], {});
	const array = [1, 2, 3, 4];
	arrayMoveItem(array, 0, 2);
	assert.deepEqual(array, [2, 3, 1, 4]);
	arrayMoveItem(array, 3, 1);
	assert.deepEqual(array, [2, 4, 3, 1]);
	arrayMoveItem(array, 2, 2);
	assert.deepEqual(array, [2, 4, 3, 1]);
});

/**
 * Flush pending promises and timers in the upload queue.
 * @param times - Number of macrotask rounds.
 */
async function flush(times = 10) {
	for (let i = 0; i < times; i++)
		await delayMillisecond(0);
}

test("editVideo sends the desired part order with existing identifiers and new asset IDs", async () => {
	const { bindings, state, run } = setupSubmission("editVideo", { success: true, videoId: 1 });
	bindings.parts.value = [
		{ key: "part-a", title: "  Renamed  ", state: "done", progress: 100, result: { assetId: "aa11aa11aa11aa11aa11aa11aa11aa11" }, existing: true },
		{ key: "part-b", title: "", state: "done", progress: 100, result: { link: "https://example.com/legacy.mpd" }, existing: true },
		{ key: "part-c", file: { name: "new.webm" }, title: "New Part", state: "done", progress: 100, result: { assetId: "bb22bb22bb22bb22bb22bb22bb22bb22" } },
	];
	await run();
	assert.deepEqual(JSON.parse(JSON.stringify(state.requests[0].videoPart)), [
		{ videoPartTitle: "Renamed", assetId: "aa11aa11aa11aa11aa11aa11aa11aa11" },
		{ videoPartTitle: "", link: "https://example.com/legacy.mpd" },
		{ videoPartTitle: "New Part", assetId: "bb22bb22bb22bb22bb22bb22bb22bb22" },
	]);
	assert.deepEqual(state.messages, ["toast.parts_pending_review"]);
});

test("editVideo asks for confirmation when a published existing part was removed", async () => {
	const confirmations = [];
	const { bindings, state, run } = setupSubmission("editVideo", { success: true, videoId: 1 }, {
		confirm: (message) => {
			confirmations.push(message);
			return false;
		},
	});
	bindings.initialPartsSnapshot.push(
		{ key: "part-0", pendingReview: undefined },
		{ key: "part-removed", pendingReview: undefined },
		{ key: "part-pending", pendingReview: true },
	);
	await run();
	assert.deepEqual(confirmations, ["confirm.remove_published_parts"]);
	assert.equal(state.requests.length, 0);
});

test("editVideo does not confirm when only pending or no existing parts were removed", async () => {
	const confirmations = [];
	const { bindings, state, run } = setupSubmission("editVideo", { success: true, videoId: 1 }, {
		confirm: (message) => {
			confirmations.push(message);
			return true;
		},
	});
	bindings.initialPartsSnapshot.push(
		{ key: "part-0", pendingReview: undefined },
		{ key: "part-pending", pendingReview: true },
	);
	await run();
	assert.deepEqual(confirmations, []);
	assert.equal(state.requests.length, 1);
	assert.equal(state.messages.length, 0);
});

test("edit-mode non-COS provider marks the part failed without falling back to TUS", async () => {
	const state = { messages: [], targetRequests: [], completes: [], starts: [], resumes: [], aborts: [] };
	const storage = new Map();
	const parts = { value: [] };
	const uploadComplete = {
		get value() {
			return parts.value.length > 0 && parts.value.every(part => part.state === "done");
		},
	};
	const cosVideo = {
		get value() {
			return parts.value.some(part => part.cos);
		},
	};
	const bindings = {
		parts,
		nextPartKey: 0,
		uploadComplete,
		cosVideo,
		disposed: false,
		props: { isEditing: true, kvid: 1 },
		useSelfUserInfoStore: () => ({ userInfo: { uid: 7 } }),
		localStorage: {
			getItem: key => storage.get(key) ?? null,
			setItem: (key, value) => storage.set(key, value),
			removeItem: key => storage.delete(key),
		},
		getUploadTarget: async (kind, assetId) => {
			state.targetRequests.push([kind, assetId]);
			return { success: true, provider: "cloudflare" };
		},
		startCosUpload: async () => {
			throw new Error("must not be called");
		},
		completeUploadTarget: async () => ({ success: true, message: "ok" }),
		arrayRemoveItem: (array, item) => {
			const index = array.indexOf(item);
			if (index !== -1) array.splice(index, 1);
		},
		api: { video: { TusFileUploader: function () { throw new Error("TUS must not be used in edit mode"); } } },
		useToast: message => state.messages.push(message),
		t: key => key,
	};
	const names = ["addPart", "processQueue", "uploadPart", "pausePart", "resumePart", "removePart"];
	const handlers = loadHandlers("components/UploadEditor.vue", names, bindings);
	handlers.addPart({ name: "a.webm", size: 1, lastModified: 1, type: "video/webm" });
	handlers.processQueue();
	await flush();
	assert.equal(parts.value[0].state, "failed");
	assert.deepEqual(state.messages, ["toast.add_part_requires_cos"]);
	assert.equal(state.starts.length, 0);
});

test("card shows the pending parts badge for a published video", () => {
	const { statusBadges } = setupStatus({ status: "published", pendingPartCount: 2 });
	assert.equal(statusBadges.value.length, 1);
	assert.equal(statusBadges.value[0].color, "yellow");
	assert.equal(statusBadges.value[0].label, "video_status.parts_under_review(2)");
	assert.equal(statusBadges.value[0].icon, "gavel");
});

test("card omits the pending parts badge when zero or absent", () => {
	for (const pendingPartCount of [0, undefined]) {
		const { statusBadges } = setupStatus({ status: "published", pendingPartCount });
		assert.equal(statusBadges.value.length, 0);
	}
});

/**
 * Prepare the multi-part upload queue with in-memory COS stubs.
 * @returns Mutable state, parts and the queue handlers.
 */
function setupUploadQueue() {
	const state = { messages: [], targetRequests: [], completes: [], starts: [], resumes: [], aborts: [] };
	const storage = new Map();
	const parts = { value: [] };
	const uploadComplete = {
		get value() {
			return parts.value.length > 0 && parts.value.every(part => part.state === "done");
		},
	};
	const cosVideo = {
		get value() {
			return parts.value.some(part => part.cos);
		},
	};
	const bindings = {
		parts,
		nextPartKey: 0,
		uploadComplete,
		cosVideo,
		disposed: false,
		markRaw: value => value,
		useSelfUserInfoStore: () => ({ userInfo: { uid: 7 } }),
		localStorage: {
			getItem: key => storage.get(key) ?? null,
			setItem: (key, value) => storage.set(key, value),
			removeItem: key => storage.delete(key),
		},
		getUploadTarget: async (kind, assetId) => {
			state.targetRequests.push([kind, assetId]);
			return { success: true, provider: "cos", assetId: "asset-1" };
		},
		startCosUpload: async (target, file) => {
			const control = { resolve: undefined, reject: undefined };
			const process = new Promise((resolve, reject) => {
				control.resolve = resolve;
				control.reject = reject;
			});
			state.starts.push(control);
			return {
				process,
				abort() { state.aborts.push(file.name); },
				resume() { state.resumes.push(file.name); },
			};
		},
		completeUploadTarget: async (assetId, versionId) => {
			state.completes.push([assetId, versionId]);
			return { success: true, message: "ok" };
		},
		arrayRemoveItem: (array, item) => {
			const index = array.indexOf(item);
			if (index !== -1) array.splice(index, 1);
		},
		api: { video: {} },
		useToast: message => state.messages.push(message),
		t: key => key,
	};
	const names = ["addPart", "processQueue", "uploadPart", "pausePart", "resumePart", "removePart"];
	const handlers = loadHandlers("components/UploadEditor.vue", names, bindings);
	return { bindings, state, storage, parts, handlers };
}

test("uploadPart COS path completes the uploaded version and records its asset ID", async () => {
	const { state, storage, parts, handlers } = setupUploadQueue();
	handlers.addPart({ name: "video.webm", size: 123, lastModified: 456, type: "video/webm" });
	handlers.processQueue();
	await flush();
	assert.deepEqual(state.targetRequests, [["video", undefined]]);
	assert.equal(parts.value[0].state, "uploading");
	state.starts[0].resolve({ VersionId: "version-1" });
	await flush();
	assert.deepEqual(state.completes, [["asset-1", "version-1"]]);
	assert.equal(parts.value[0].result.assetId, "asset-1");
	assert.equal(parts.value[0].state, "done");
	assert.equal(parts.value[0].cos, true);
	assert.equal(storage.size, 0);
	assert.deepEqual(state.messages, ["toast.uploaded_transcoding"]);
});

test("the queue pauses the uploading part, starts the next one and resumes the paused uploader", async () => {
	const { state, parts, handlers } = setupUploadQueue();
	handlers.addPart({ name: "a.webm", size: 1, lastModified: 1, type: "video/webm" });
	handlers.addPart({ name: "b.webm", size: 2, lastModified: 2, type: "video/webm" });
	handlers.processQueue();
	await flush();
	const [partA, partB] = parts.value;
	assert.equal(partA.state, "uploading");
	assert.equal(partB.state, "queued");
	assert.equal(state.starts.length, 1);
	// 暂停上传中的分 P 后，下一个排队分 P 立即开始上传。
	handlers.pausePart(partA);
	assert.equal(partA.state, "paused");
	assert.deepEqual(state.aborts, ["a.webm"]);
	assert.equal(partB.state, "uploading");
	await flush();
	assert.equal(state.starts.length, 2);
	// 恢复暂停的分 P 只会重新排队，等待正在上传的分 P 完成。
	handlers.resumePart(partA);
	assert.equal(partA.state, "queued");
	// 后一个分 P 完成后，队列恢复暂停分 P 既有的上传任务，而不是重新开始上传。
	state.starts[1].resolve({ VersionId: "version-2" });
	await flush();
	assert.equal(partB.state, "done");
	assert.equal(partA.state, "uploading");
	assert.deepEqual(state.resumes, ["a.webm"]);
	assert.equal(state.starts.length, 2);
	// 原来的上传 Promise 解决后，分 P 标记为完成。
	state.starts[0].resolve({ VersionId: "version-1" });
	await flush();
	assert.equal(partA.state, "done");
	assert.deepEqual(state.completes, [["asset-1", "version-2"], ["asset-1", "version-1"]]);
	assert.deepEqual(state.messages, ["toast.uploaded_transcoding"]);
});

test("removing a part ignores the late resolution of its upload", async () => {
	const { state, parts, handlers } = setupUploadQueue();
	handlers.addPart({ name: "a.webm", size: 1, lastModified: 1, type: "video/webm" });
	handlers.processQueue();
	await flush();
	const part = parts.value[0];
	assert.equal(part.state, "uploading");
	handlers.removePart(part);
	assert.equal(parts.value.length, 0);
	assert.deepEqual(state.aborts, ["a.webm"]);
	state.starts[0].resolve({ VersionId: "version-1" });
	await flush();
	assert.notEqual(part.state, "done");
	assert.deepEqual(state.completes, []);
	assert.deepEqual(state.messages, []);
});

/**
 * Prepare the card's deletion handler with an in-memory API.
 * @param response - Result or exception returned by the fake API.
 * @returns Mutable state and the deletion handler.
 */
function setupDeletion(response) {
	const state = { requests: [], emitted: [], messages: [] };
	const bindings = {
		props: { videoId: 1 }, isDeleting: { value: false }, flyoutDeleteConfirm: { value: "anchor" },
		api: { video: { deleteSelfVideo: async (request) => {
			state.requests.push(request);
			if (response instanceof Error) throw response;
			return response;
		} } },
		emits: (...args) => state.emitted.push(args),
		useToast: message => state.messages.push(message), t: key => key,
	};
	return { state, bindings, run: loadHandlers("components/ContentsManagementVideoCard.vue", ["deleteVideo"], bindings).deleteVideo };
}

test("successful deletion closes the dialog and notifies the list", async () => {
	const { state, bindings, run } = setupDeletion({ success: true });
	await run();
	assert.deepEqual(state.emitted, [["deleted", 1]]);
	assert.equal(bindings.flyoutDeleteConfirm.value, undefined);
	assert.equal(bindings.isDeleting.value, false);
	assert.equal(state.requests[0].videoId, 1);
});

for (const [scenario, response] of [["business failure", { success: false }], ["network error", new Error("offline")]]) {
	test(`deletion ${scenario} keeps the card and allows retry`, async () => {
		const { state, bindings, run } = setupDeletion(response);
		await run();
		assert.equal(state.emitted.length, 0);
		assert.equal(bindings.flyoutDeleteConfirm.value, "anchor");
		assert.equal(bindings.isDeleting.value, false);
		assert.equal(state.messages.length, 1);
		await run();
		assert.equal(state.requests.length, 2);
	});
}

test("an in-flight deletion cannot be duplicated", async () => {
	const { state, bindings, run } = setupDeletion({ success: true });
	bindings.isDeleting.value = true;
	await run();
	assert.equal(state.requests.length, 0);
});

/**
 * Prepare list loading and statistics without fetching real videos.
 * @param getVideos - In-memory video listing function.
 * @returns Mutable state and the list handlers.
 */
function setupList(getVideos = async () => ({ success: true, videosCount: 0, videos: [] })) {
	const state = { requests: [], clearedInputs: [] };
	const fileInput = { value: { accept: "video/*" } };
	const bindings = {
		videos: { value: undefined },
		files: [],
		successfulUploaded: { value: false },
		showEditor: { value: false },
		fileInput,
		arrayClearAll: (array) => { array.length = 0; },
		clearFileInput: input => state.clearedInputs.push(input),
		computed: getter => ({ get value() { return getter(); } }),
		selfUserInfoStore: { isLoggedIn: true, userInfo: { uid: 7 } },
		headerCookie: { cookie: "uuid=test; token=test" },
		api: { video: { getSelfVideos: async (headerCookie) => {
			state.requests.push(headerCookie);
			return getVideos(headerCookie);
		} } },
	};
	const handlers = loadHandlers("pages/contents-management/upload.vue", ["videoRequestId", "totalViewCount", "fetchUserVideoData", "removeVideo", "resetUploadEditor", "handleSubmitted"], bindings);
	return { bindings, state, handlers };
}

test("list statistics use actual data and update after deletion, including zero", () => {
	const { bindings, handlers } = setupList();
	assert.equal(handlers.totalViewCount.value, undefined);
	bindings.videos.value = { success: true, videosCount: 2, videos: [{ videoId: 1, watchedCount: 120 }, { videoId: 2, watchedCount: 0 }] };
	assert.equal(handlers.totalViewCount.value, 120);
	handlers.removeVideo(1);
	assert.equal(bindings.videos.value.videosCount, 1);
	assert.equal(handlers.totalViewCount.value, 0);
	handlers.removeVideo(1);
	assert.equal(bindings.videos.value.videosCount, 1);
	handlers.removeVideo(2);
	assert.equal(bindings.videos.value.videosCount, 0);
});

test("the self-video publish status map covers every backend status", () => {
	const { selfVideoPublishStatusMap } = loadHandlers("pages/contents-management/upload.vue", ["selfVideoPublishStatusMap"], {});
	assert.deepEqual({ ...selfVideoPublishStatusMap }, {
		transcoding: "processing",
		transcode_failed: "failed",
		pending_review: "under_review",
		published: "published",
	});
});

test("list requests pass the SSR cookie header to the self-videos API", async () => {
	const { bindings, state, handlers } = setupList();
	await handlers.fetchUserVideoData();
	assert.deepEqual(state.requests, [bindings.headerCookie]);
});

test("late list responses cannot replace a different user's videos", async () => {
	const pending = [];
	const { bindings, handlers } = setupList(() => new Promise(resolve => pending.push(resolve)));
	const first = handlers.fetchUserVideoData();
	bindings.selfUserInfoStore.userInfo.uid = 8;
	const second = handlers.fetchUserVideoData();
	pending[1]({ success: true, videosCount: 1, videos: [{ videoId: 2 }] });
	await second;
	pending[0]({ success: true, videosCount: 1, videos: [{ videoId: 1 }] });
	await first;
	assert.equal(bindings.videos.value.videos[0].videoId, 2);
});

test("failed list requests do not display a fabricated zero total", async () => {
	const { bindings, handlers } = setupList(async () => ({ success: false, message: "offline", videosCount: 0, videos: [] }));
	await handlers.fetchUserVideoData();
	assert.equal(bindings.videos.value, undefined);
	assert.equal(handlers.totalViewCount.value, undefined);
});

test("the submitted handler resets the editor and refetches videos", async () => {
	const { bindings, state, handlers } = setupList();
	bindings.files.push({ name: "video.webm" });
	bindings.successfulUploaded.value = true;
	bindings.showEditor.value = true;
	await handlers.handleSubmitted();
	assert.equal(bindings.files.length, 0);
	assert.equal(bindings.successfulUploaded.value, false);
	assert.equal(bindings.showEditor.value, false);
	assert.deepEqual(state.clearedInputs, [bindings.fileInput]);
	assert.equal(state.requests.length, 1);
	assert.equal(bindings.videos.value.videosCount, 0);
});

test("manual refresh keeps the current list while loading and replaces it on success", async () => {
	const pending = [];
	const { bindings, handlers } = setupList(() => new Promise(resolve => pending.push(resolve)));
	const currentVideos = { success: true, videosCount: 1, videos: [{ videoId: 1 }] };
	bindings.videos.value = currentVideos;
	const refresh = handlers.fetchUserVideoData(true);
	assert.equal(bindings.videos.value, currentVideos);
	pending[0]({ success: true, videosCount: 1, videos: [{ videoId: 2 }] });
	await refresh;
	assert.equal(bindings.videos.value.videos[0].videoId, 2);
});

test("manual refresh failure keeps the current list", async () => {
	const { bindings, handlers } = setupList(async () => ({ success: false, message: "offline", videosCount: 0, videos: [] }));
	const currentVideos = { success: true, videosCount: 1, videos: [{ videoId: 1 }] };
	bindings.videos.value = currentVideos;
	await handlers.fetchUserVideoData(true);
	assert.equal(bindings.videos.value, currentVideos);
});

/**
 * 使用会暴露插值参数的翻译模拟函数准备卡片状态计算。
 * @param props - 卡片状态属性。
 * @returns 卡片状态计算值。
 */
function setupStatus(props) {
	const bindings = {
		props,
		computed: getter => ({ get value() { return getter(); } }),
		t: (key, args) => args?.length ? `${key}(${args.join("|")})` : key,
	};
	return loadHandlers("components/ContentsManagementVideoCard.vue", ["tierStates", "isTierProcessing", "statusBadges"], bindings);
}

test("card shows failed processing in red with an error icon", () => {
	const { statusBadges } = setupStatus({ status: "failed" });
	assert.equal(statusBadges.value.length, 1);
	assert.equal(statusBadges.value[0].color, "red");
	assert.equal(statusBadges.value[0].label, "video_status.failed");
	assert.equal(statusBadges.value[0].icon, "error");
});

test("card appends multi-part progress to processing and failed badges only", () => {
	for (const status of ["processing", "failed"]) {
		const { statusBadges } = setupStatus({ status, readyPartCount: 2, totalPartCount: 3 });
		assert.equal(statusBadges.value[0].detail, "video_status.part_count(2|3)");
	}
	assert.equal(setupStatus({ status: "processing", readyPartCount: 0, totalPartCount: 1 }).statusBadges.value[0].detail, undefined);
	assert.equal(setupStatus({ status: "under_review", readyPartCount: 3, totalPartCount: 3 }).statusBadges.value[0].detail, undefined);
});

test("card shows processing for a published video with pending tiers and aggregates tier states in resolution order", () => {
	const { statusBadges, tierStates } = setupStatus({
		status: "published",
		partStatuses: [{ tiers: { "480p": "ready", "720p": "processing", "1080p": "queued" } }],
	});
	assert.equal(statusBadges.value.length, 1);
	assert.equal(statusBadges.value[0].color, "blue");
	assert.equal(statusBadges.value[0].label, "video_status.processing");
	assert.equal(statusBadges.value[0].loading, true);
	assert.equal(statusBadges.value[0].tooltip, undefined);
	assert.deepEqual(JSON.parse(JSON.stringify(tierStates.value)), [
		{ tier: "480p", state: "ready" },
		{ tier: "720p", state: "processing" },
		{ tier: "1080p", state: "queued" },
	]);
});

test("card aggregates tier states across parts by priority and omits skipped-only tiers", () => {
	const { tierStates } = setupStatus({
		partStatuses: [
			{ tiers: { "720p": "ready", "1080p": "ready" } },
			{ tiers: { "720p": "failed", "1080p": "skipped" } },
		],
	});
	assert.deepEqual(JSON.parse(JSON.stringify(tierStates.value)), [
		{ tier: "720p", state: "failed" },
		{ tier: "1080p", state: "ready" },
	]);

	const skippedOnly = setupStatus({
		partStatuses: [
			{ tiers: { "1080p": "skipped" } },
			{ tiers: { "1080p": "skipped" } },
		],
	});
	assert.deepEqual(JSON.parse(JSON.stringify(skippedOnly.tierStates.value)), []);
});

test("card does not duplicate processing while the main processing or failed badge is shown", () => {
	for (const status of ["processing", "failed"]) {
		const { statusBadges, isTierProcessing } = setupStatus({
			status,
			partStatuses: [{ tiers: { "720p": "processing" } }],
		});
		assert.equal(isTierProcessing.value, false);
		assert.equal(statusBadges.value.length, 1);
		assert.equal(statusBadges.value[0].label, `video_status.${status}`);
		assert.equal(statusBadges.value[0].tooltip, undefined);
	}
});

test("published card with all tiers ready has no badges", () => {
	const { statusBadges, isTierProcessing, tierStates } = setupStatus({
		status: "published",
		partStatuses: [{ tiers: { "480p": "ready", "720p": "ready", "1080p": "ready" } }],
	});
	assert.equal(isTierProcessing.value, false);
	assert.equal(statusBadges.value.length, 0);
	assert.equal(tierStates.value.length, 3);
});

test("rejected badge tooltip uses the reject reason", () => {
	const { statusBadges } = setupStatus({ status: "rejected", rejectReason: "Incorrect category" });
	assert.equal(statusBadges.value[0].tooltip, "Incorrect category");
});

test("card displays known zero views and omits unavailable counts; list has no mock metrics", () => {
	const card = fs.readFileSync(path.resolve(testDirectory, "../components/ContentsManagementVideoCard.vue"), "utf8");
	const viewCondition = card.match(/v-if="([^"]+)" icon="play"/)[1];
	assert.equal(vm.runInNewContext(viewCondition, { viewCount: 0 }), true);
	assert.equal(vm.runInNewContext(viewCondition, { viewCount: undefined }), false);
	assert.match(card, /<DateTime :dateTime="date \?\? null" showTime/);
	const list = fs.readFileSync(path.resolve(testDirectory, "../pages/contents-management/upload.vue"), "utf8");
	assert.doesNotMatch(list, /:(upvoteCount|downvoteCount|commentCount|danmakuCount|collectCount)="\d/);
	assert.doesNotMatch(card, /2333\/33\/33/);
});
