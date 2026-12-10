<docs>
	### 视频上传与编辑
</docs>

<script setup lang="ts">
	import { type JSONContent } from "@tiptap/vue-3";
	import { completeUploadTarget, getUploadTarget, startCosUpload } from "../composables/api/Video/CosUpload";
	import {
		type UploadState,
		VideoUploadError,
		clearR2UploadSession,
		completeR2VideoUpload,
		getR2UploadSession,
		requestR2VideoUploadTarget,
		saveR2UploadSession,
		startR2VideoUpload,
	} from "../composables/api/Video/R2Upload";
	import type { SelfVideoPartReviewDto, SelfVideoPreviewRequestDto, SelfVideoPreviewSlot, UploaderGetVideoByKvidResponseDto, VideoAssetUploadPartDto } from "../composables/api/Video/VideoControllerDto";

	const { t } = useI18n();
	const formatReviewReason = useVideoReviewReason();
	const headerCookie = useRequestHeaders(["cookie"]);

	const BASE_THUMBNAIL_URL = "static/images/thumbnail.png"; // FIXME: Nuxt Image 的 src 为 undefined 或 "" 时会出错，见 https://github.com/nuxt/image/issues/1299

	const props = defineProps<
		{
			isEditing: false;
			files: File[];
		} | {
			isEditing: true;
			kvid: number;
		}
	>();

	const emits = defineEmits<{
		submitted: [videoId: number];
	}>();

	const copyright = ref<Copyright>("original"); // 视频版权
	const title = ref(""); // 视频标题
	const category = ref(""); // 视频分类
	const originalAuthor = ref(""); // 原作者
	const originalLink = ref(""); // 原视频链接
	const pushToFeed = ref(true); // 是否发布到动态
	const ensureOriginal = ref(false); // 声明为原创
	const thumbnailBlob = ref<string>(); // 封面图 Blob
	const thumbnailUrl = ref<string>(BASE_THUMBNAIL_URL); // 封面图 Blob 或 URL
	const coverPreviewUrl = ref<string>(); // COS 封面在云函数处理完成前不可访问，先用本地裁剪结果预览
	const currentLanguage = computed(getCurrentLocale); // 当前用户的语言
	const tags = reactive<Map<VideoTag["tagId"], VideoTag>>(new Map()); // 视频标签
	const displayTags = computed<DisplayVideoTag[]>(() => [...tags.values()].map(tagName => getDisplayVideoTagWithCurrentLanguage(currentLanguage.value, tagName))); // 用于显示的 TAG，相较于上方的 tags 数据结构更简单。
	const description = ref<string>(""); // 视频简介
	const descriptionEditor = ref<InstanceType<typeof TextEditorRtf>>();

	/** 分 P 上传项目。 */
	interface UploadPart {
		/** 分 P 的唯一键，用于列表渲染与拖拽排序。 */
		key: string;
		/** 视频文件，编辑模式中既有分 P 没有文件。 */
		file?: File;
		/** 分 P 标题，默认为文件名。 */
		title: string;
		/** 上传状态。 */
		state: UploadState;
		/** 上传进度百分比。 */
		progress: number;
		/** 后端分配的 R2 视频素材 ID。 */
		assetId?: string;
		/** 本次 R2 上传代次 ID。 */
		uploadId?: string;
		/** 已传完、可直接重试上传确认的完整分片清单。 */
		uploadedParts?: VideoAssetUploadPartDto[];
		/** 上次失败后是否允许复用原素材会话续传剩余分片？ */
		canResume?: boolean;
		/** 上传或确认失败时的错误提示文本。 */
		errorMessage?: string;
		/** 可中止的当前上传任务。 */
		uploader?: { abort(): void };
		/** 上传完成后的投稿数据，R2 为素材 ID，编辑历史分 P 可能保留播放链接。 */
		result?: { assetId: string } | { link: string };
		/** 是否已被移除？移除后迟到的上传结果将被忽略。 */
		removed?: boolean;
		/** 首次上传是否仍在准备或进行？用于避免重复启动上传。 */
		preparing?: boolean;
		/** 是否为编辑模式中从稿件加载的既有分 P？ */
		existing?: boolean;
		/** 已有分 P 的稳定 ID。 */
		partId?: string;
		/** 加载编辑页时已有的源，用于取消本地换源。 */
		savedResult?: { assetId: string } | { link: string };
		/** 分 P 与换源修订的审核和转码信息。 */
		review?: SelfVideoPartReviewDto;
	}

	type CreatorVideo = NonNullable<UploaderGetVideoByKvidResponseDto["video"]>;

	const parts = ref<UploadPart[]>([]); // 分 P 上传列表，按当前顺序上传与提交
	let initialPublishedPartKeys: string[] = [];
	const videoDetails = shallowRef<CreatorVideo>();
	const latestVideoDetails = shallowRef<CreatorVideo>();
	const reviewConflict = ref(false);
	const isCheckingStatus = ref(false);
	const isDiscardingRevision = ref(false);
	const isDeletingVideo = ref(false);
	const isReadOnly = computed(() => props.isEditing && (reviewConflict.value || videoDetails.value?.isLocked || videoDetails.value?.reviewVersion === undefined));
	const visibleVideoDetails = computed(() => latestVideoDetails.value ?? videoDetails.value);
	const formVersion = ref(0);
	const reviewStatus = computed(() => visibleVideoDetails.value?.reviewStatus);
	const metadataRevision = computed(() => visibleVideoDetails.value?.pendingRevision);
	const videoRejectionReasons = computed(() => formatReviewReason({
		reasonCodes: visibleVideoDetails.value?.rejectReasonCodes,
		reasonSnapshot: visibleVideoDetails.value?.rejectReasonSnapshot,
		reasonDetail: visibleVideoDetails.value?.rejectReasonDetail,
	}));
	const revisionReasons = computed(() => formatReviewReason(metadataRevision.value?.reason));
	const conflictCode = ref<string>();
	const previewRequest = shallowRef<SelfVideoPreviewRequestDto>();
	const isPreviewOpen = computed({
		get: () => previewRequest.value !== undefined,
		set: (value: boolean) => {
			if (!value) previewRequest.value = undefined;
		},
	});
	let lastEditRequest: { payload: string; requestId: string } | undefined;
	let lastDeleteRequest: { reviewVersion: number; requestId: string } | undefined;
	const discardRequestIds = new Map<string, string>();
	let nextPartKey = 0;
	const uploadComplete = computed(() => parts.value.length > 0 && parts.value.every(part => part.state === "queued"));
	const partsDragover = ref(false); // 是否有文件正拖入分 P 列表
	const draggingPartKey = ref<string>(); // 正在拖拽排序的分 P 键
	const dragOffsetY = ref(0); // 拖拽中的分 P 纵向位移
	let dragStartClientY = 0;
	let dragStartIndex = 0;
	let dragRowStride = 0;
	let dragBaseTop = 0;
	let dragPointerOffsetY = 0;
	let disposed = false;
	const isCommitButtonLoading = ref<boolean>(false); // 投稿按钮是否在 loading 状态
	const submittedVideoId = ref<number>(); // 投稿成功后的 KVID，防止重复投稿
	const isCoverCropperOpen = ref<boolean>(false); // 封面图裁剪器是否开启状态
	const isUploadingCover = ref<boolean>(false); // 是否正在上传封面图
	const isNetworkImage = computed(() => thumbnailUrl.value !== BASE_THUMBNAIL_URL); // 封面图是静态资源图片还是网图，即用户是否已经完成封面图上传
	const provider = computed(() => isNetworkImage.value ? "cos" : undefined); // 根据 isNetworkImage 的值判断是否使用 COS 图片地址
	// 视频分类
	const VIDEO_CATEGORY = new Map([
		["anime", t("category.anime")],
		["music", t("category.music")],
		["otomad", t("category.otomad")],
		["tech", t("category.tech")],
		["design", t("category.design")],
		["game", t("category.game")],
		["misc", t("category.misc")],
	]);
	const contextualToolbar = ref<FlyoutModel>(); // TAG 的工具烂浮窗
	const hoveredTagContent = ref<[number, string]>(); // 鼠标 hover 的 TAG
	const hideExceptMe = ref(false);
	const hideTimeoutId = ref<Timeout>();
	// Element refs
	const flyoutTag = ref<FlyoutModel>();
	const thumbnailInput = ref<HTMLInputElement>();
	const partFileInput = ref<HTMLInputElement>();
	const replacePartFileInput = ref<HTMLInputElement>();
	let replacingPartKey: string | undefined;
	const partsListElement = ref<HTMLElement>();
	const cropper = ref<InstanceType<typeof ImageCropper>>(); // 图片裁剪器对象

	/**
	 * 上传文件无效。
	 */
	function invalidUploaded() {
		useToast(t("toast.unsupported_file"), "error");
		clearFileInput(thumbnailInput);
	}

	/**
	 * 验证 MIME 类型。
	 * @param fileList - 文件列表。
	 * @returns 获取符合条件的图片列表。
	 */
	function getValidFiles(fileList?: FileList | null) {
		if (!fileList || fileList.length === 0) return [];
		const files: File[] = [];
		for (const file of fileList)
			if (file.type.startsWith("image"))
				files.push(file);
		return files;
	}

	/**
	 * 在上传缩略图时调用。
	 * @param e - 普通事件。
	 */
	async function onChangeThumbnail(e: Event) {
		if (isReadOnly.value) return;
		const input = e.target as HTMLInputElement;
		const thumbnails = getValidFiles(input.files);

		if (thumbnails.length > 0) {
			thumbnailBlob.value = await fileToBlob(thumbnails[0]);
			isCoverCropperOpen.value = true;
			input.value = ""; // 读取完用户上传的文件后，需要清空 input，以免用户在下次上传同一个文件时无法触发 change 事件。
		} else if (input.files?.length)
			invalidUploaded();
	}

	/**
	 * 清除已经上传完成的图片，释放内存。
	 */
	function clearBlobUrl() {
		if (thumbnailBlob.value) {
			URL.revokeObjectURL(thumbnailBlob.value);
			thumbnailBlob.value = undefined;
		}
	}

	/**
	 * 替换本地封面预览，并释放上一张预览占用的内存。
	 * @param blob - 裁剪后的封面图，不传时只清除预览。
	 */
	function setCoverPreview(blob?: Blob) {
		if (coverPreviewUrl.value) URL.revokeObjectURL(coverPreviewUrl.value);
		coverPreviewUrl.value = blob ? URL.createObjectURL(blob) : undefined;
	}

	/**
	 * 上传封面图（继续使用 COS STS 凭证与 versionId 校验）。
	 */
	async function handleSubmitCoverImage() {
		if (isReadOnly.value) return;
		isUploadingCover.value = true;
		try {
			const blob = await cropper.value?.getCropBlobData();
			if (!blob) throw new Error("Missing cropped image");
			const target = await getUploadTarget("cover");
			if (target.provider !== "cos" || !target.image || !target.assetId)
				throw new Error("Missing COS cover upload target");
			const upload = await startCosUpload(target, blob, () => undefined);
			const result = await upload.process;
			if (!result.VersionId) throw new Error("COS version ID missing");
			await completeUploadTarget(target.assetId, result.VersionId);
			setCoverPreview(blob);
			thumbnailUrl.value = target.image;
			isCoverCropperOpen.value = false;
			clearBlobUrl();
		} catch (error) {
			useToast(t("toast.cover_upload_failed"), "error");
			console.error("ERROR", "Cover upload failed:", error);
		} finally {
			isUploadingCover.value = false;
		}
	}

	/**
	 * 将数组中的一个项目从原索引值移动到目标索引值。
	 * @template T - 数组项目的类型。
	 * @param array - 数组。
	 * @param from - 原索引值。
	 * @param to - 目标索引值。
	 * @returns 移动后的同一个数组。
	 */
	function arrayMoveItem<T>(array: T[], from: number, to: number): T[] {
		if (from === to) return array;
		const [item] = array.splice(from, 1);
		array.splice(to, 0, item);
		return array;
	}

	/**
	 * 将一个视频文件追加到分 P 列表末尾。
	 * @param file - 视频文件。
	 */
	function addPart(file: File) {
		parts.value.push({
			key: `part-${nextPartKey++}`,
			file,
			title: file.name,
			state: "idle",
			progress: 0,
		});
	}

	/**
	 * 判断分 P 是否正处于进行中的上传阶段。
	 * @param state - 分 P 当前上传状态。
	 * @returns 是否正在请求地址、上传或确认结果？
	 */
	function isPartActive(state: UploadState): boolean {
		return state === "requesting" || state === "uploading" || state === "confirming";
	}

	/**
	 * 队列中没有正在上传的分 P 时，按列表顺序启动下一个等待中的分 P。
	 */
	function processQueue() {
		if (disposed || isReadOnly.value) return;
		if (parts.value.some(part => isPartActive(part.state))) return;
		const next = parts.value.find(part => part.state === "idle");
		if (next) void uploadPart(next);
	}

	/**
	 * 根据 R2 视频上传异常类型返回对应的用户提示文案。
	 * @param error - 捕获到的异常对象。
	 * @returns 本地化提示文案。
	 */
	function getUploadErrorMessage(error: unknown): string {
		if (error instanceof VideoUploadError)
			switch (error.code) {
				case "url_expired": return t("toast.upload_url_expired");
				case "missing_etag": return t("toast.upload_missing_etag");
				case "verification_failed": return t("toast.upload_verification_failed");
				case "network_error": return t("toast.upload_network_error");
				case "auth_expired": return t("toast.upload_must_logged_in");
				case "upload_limit_exceeded": return t("toast.upload_limit_exceeded");
				case "upload_storage_timeout": return t("toast.upload_storage_timeout");
				case "not_queued": return t("toast.upload_not_queued");
				default: return t("toast.upload_failed");
			}
		return t("toast.upload_failed");
	}

	/**
	 * 通过 R2 Multipart 分片上传单个分 P，并在完成后通知后端合并校验入队。
	 * @param part - 分 P 上传项目。
	 */
	async function uploadPart(part: UploadPart) {
		if (part.removed || disposed || part.state !== "idle" || part.preparing) return;
		const file = part.file;
		if (!file || !Number.isSafeInteger(file.size) || file.size === 0) {
			const message = t("toast.upload_file_not_found");
			part.state = "failed";
			part.errorMessage = message;
			useToast(message, "error");
			return;
		}

		part.preparing = true;
		part.state = "requesting";
		part.result = undefined;
		part.errorMessage = undefined;

		const finish = (assetId: string) => {
			clearR2UploadSession(file, assetId);
			if (part.removed || disposed) return;
			part.progress = 100;
			part.canResume = false;
			part.uploadedParts = undefined;
			part.result = { assetId };
			part.state = "queued";
			if (uploadComplete.value)
				useToast(t("toast.uploaded_transcoding"), "success");
		};

		const confirmPart = async (assetId: string, uploadId: string, uploadedParts: VideoAssetUploadPartDto[]) => {
			part.progress = 100;
			part.state = "confirming";
			part.uploadedParts = uploadedParts;
			await completeR2VideoUpload(assetId, { uploadId, size: file.size, parts: uploadedParts });
			finish(assetId);
		};

		try {
			if (part.canResume && part.assetId && part.uploadId && part.uploadedParts) {
				await confirmPart(part.assetId, part.uploadId, part.uploadedParts);
				return;
			}

			part.progress = 0;
			const previousAssetId = (part.canResume ? part.assetId : undefined) ?? getR2UploadSession(file)?.assetId;
			part.assetId = previousAssetId;
			const requestTarget = async () => {
				try {
					return await requestR2VideoUploadTarget(file.size, previousAssetId);
				} catch (error) {
					if (!previousAssetId || !(error instanceof VideoUploadError) || error.code !== "upload_session_expired")
						throw error;

					clearR2UploadSession(file, previousAssetId);
					part.assetId = undefined;
					part.uploadId = undefined;
					if (part.removed || disposed) throw error;
					return await requestR2VideoUploadTarget(file.size);
				}
			};

			const target = await requestTarget();
			if (target.uploaded) {
				finish(target.assetId);
				return;
			}

			saveR2UploadSession(file, target);
			if (part.removed || disposed) return;
			part.assetId = target.assetId;
			part.uploadId = target.uploadId;

			const completedParts = new Map(target.uploadedParts?.map(({ partNumber, etag }) => [partNumber, etag]));
			part.state = "uploading";
			const upload = startR2VideoUpload(target, file, percent => {
				if (!part.removed && !disposed) part.progress = percent;
			}, { completedParts });
			part.uploader = markRaw(upload);

			const { parts: uploadedParts } = await upload.process;
			part.uploader = undefined;
			if (part.removed || disposed) return;
			await confirmPart(target.assetId, target.uploadId, uploadedParts);
		} catch (error) {
			part.uploader = undefined;
			const resumableError = error instanceof VideoUploadError && (
				error.code === "network_error" || error.code === "url_expired" || error.code === "upload_confirmation_retryable" ||
				error.code === "upload_storage_timeout" ||
				error.status === 408 || error.status === 429 || (error.status ?? 0) >= 500
			);
			part.canResume = Boolean(part.assetId && resumableError);
			if (!part.canResume) part.uploadedParts = undefined;
			if (!part.removed && !disposed) {
				const message = getUploadErrorMessage(error);
				part.state = "failed";
				part.errorMessage = message;
				useToast(message, "error");
				console.error("ERROR", "Upload failed:", error);
			}
		} finally {
			part.preparing = false;
			processQueue();
		}
	}

	/**
	 * 获取分 P 上传状态的文字说明，上传中显示进度百分比。
	 * @param part - 分 P 上传项目。
	 * @returns 状态文字。
	 */
	function getPartStatusText(part: UploadPart) {
		const percent = `${Math.floor(part.progress)}%`;
		switch (part.state) {
			case "idle": return t("upload_part_status.idle");
			case "requesting": return t("upload_part_status.requesting");
			case "uploading": return t("upload_part_status.uploading", [percent]);
			case "confirming": return t("upload_part_status.confirming");
			case "queued": return t(part.existing && !part.file ? "upload_part_status.done" : "upload_part_status.queued");
			case "failed": return t("upload_part_status.failed");
			default: return "";
		}
	}

	/**
	 * 重试上传失败的分 P；可续传时保留原会话与已完成分片，否则申请全新上传代次。
	 * @param part - 分 P 上传项目。
	 */
	function retryPart(part: UploadPart) {
		if (isReadOnly.value || part.state !== "failed") return;
		if (!part.canResume) part.progress = 0;
		part.result = undefined;
		part.errorMessage = undefined;
		part.state = "idle";
		processQueue();
	}

	/**
	 * 判断是否必须保留该分 P 以满足最少分 P 数。
	 * @param part - 拟移除的分 P。
	 * @returns 是否禁止移除？
	 */
	function mustKeepPart(part: UploadPart) {
		if (!props.isEditing) return false;
		return parts.value.length === 1 ||
			initialPublishedPartKeys.includes(part.key) &&
			!parts.value.some(other => other.key !== part.key && initialPublishedPartKeys.includes(other.key));
	}

	/**
	 * 移除分 P，中止其上传任务并忽略迟到的上传结果。
	 * @param part - 分 P 上传项目。
	 */
	function removePart(part: UploadPart) {
		if (isReadOnly.value || mustKeepPart(part)) return;
		part.removed = true;
		part.uploader?.abort();
		arrayRemoveItem(parts.value, part);
		processQueue();
	}

	/**
	 * 获取合法的视频文件列表。
	 * @param fileList - 原生文件列表。
	 * @returns 合法的视频文件列表。
	 */
	function getValidVideoFiles(fileList?: FileList | null) {
		if (!fileList || fileList.length === 0) return [];
		const files: File[] = [];
		for (const file of fileList)
			if (file.type.startsWith("video") || file.name.endsWith(".mkv"))
				files.push(file);
		return files;
	}

	/**
	 * 追加视频文件到分 P 列表并开始排队上传。
	 * @param fileList - 原生文件列表。
	 */
	function addPartFiles(fileList?: FileList | null) {
		if (isReadOnly.value || !fileList || fileList.length === 0) return;
		const files = getValidVideoFiles(fileList);
		if (files.length === 0) {
			useToast(t("toast.unsupported_file"), "error");
			return;
		}
		for (const file of files) addPart(file);
		processQueue();
	}

	/**
	 * 为既有分 P 选择新源。
	 * @param part - 需要换源的分 P。
	 */
	function choosePartSource(part: UploadPart) {
		if (isReadOnly.value) return;
		replacingPartKey = part.key;
		replacePartFileInput.value?.click();
	}

	/**
	 * 保留分 P 标识和标题，重新排队上传所选的新源。
	 * @param event - 文件选取事件。
	 */
	function replacePartSource(event: Event) {
		const input = event.target as HTMLInputElement;
		const selected = getValidVideoFiles(input.files)[0];
		input.value = "";
		const index = parts.value.findIndex(part => part.key === replacingPartKey);
		replacingPartKey = undefined;
		if (isReadOnly.value || index === -1) return;
		if (!selected) {
			useToast(t("toast.unsupported_file"), "error");
			return;
		}
		const previous = parts.value[index];
		previous.removed = true;
		previous.uploader?.abort();
		const { key, partId, title, existing, review, savedResult } = previous;
		parts.value[index] = { key, partId, title, existing, review, savedResult, file: selected, state: "idle", progress: 0 };
		processQueue();
	}

	/**
	 * 取消尚未提交的换源上传，恢复服务端加载的素材。
	 * @param part - 正在更换素材的分 P。
	 */
	function cancelPartSource(part: UploadPart) {
		if (isReadOnly.value) return;
		const index = parts.value.indexOf(part);
		if (index === -1) return;
		part.removed = true;
		part.uploader?.abort();
		const { key, partId, title, existing, review, savedResult } = part;
		parts.value[index] = { key, partId, title, existing, review, savedResult, result: savedResult, state: "queued", progress: 100 };
		processQueue();
	}

	/**
	 * 选择分 P 视频文件事件。
	 * @param e - 普通事件。
	 */
	function onChangePartFiles(e: Event) {
		const input = e.target as HTMLInputElement;
		addPartFiles(input.files);
		input.value = ""; // 读取完用户上传的文件后，需要清空 input，以免用户在下次上传同一个文件时无法触发 change 事件。
	}

	/**
	 * 拖放视频文件到分 P 列表事件。
	 * @param e - 拖放事件。
	 */
	function onDropPartFiles(e: DragEvent) {
		partsDragover.value = false;
		addPartFiles(e.dataTransfer?.files);
	}

	/**
	 * 开始拖拽分 P 排序。
	 * @param e - 指针事件。
	 * @param part - 分 P 上传项目。
	 * @param index - 当前索引值。
	 */
	function onPartDragStart(e: PointerEvent, part: UploadPart, index: number) {
		if (isReadOnly.value) return;
		if (draggingPartKey.value || e.pointerType === "mouse" && e.button !== 0) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const rows = partsListElement.value?.querySelectorAll<HTMLElement>(".part-row");
		if (!rows?.length) return;
		draggingPartKey.value = part.key;
		dragStartClientY = e.clientY;
		dragStartIndex = index;
		dragOffsetY.value = 0;
		const rowHeight = rows[0].offsetHeight;
		dragRowStride = rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : rowHeight;
		dragBaseTop = rows[0].offsetTop;
		// 把指针位置换算到 offsetTop 坐标系：拖拽起始时行中心的 offset 坐标减去它与指针的纵向距离。
		const rowCenterOffsetY = dragBaseTop + index * dragRowStride + rowHeight / 2;
		const rowRect = rows[index].getBoundingClientRect();
		dragPointerOffsetY = rowCenterOffsetY - (rowRect.top + rowRect.height / 2 - e.clientY);
	}

	/**
	 * 拖拽分 P 排序中，按其他行的中线计算目标位置并实时重排。
	 * @param e - 指针事件。
	 * @param part - 分 P 上传项目。
	 */
	function onPartDragMove(e: PointerEvent, part: UploadPart) {
		if (draggingPartKey.value !== part.key) return;
		const delta = e.clientY - dragStartClientY;
		const index = parts.value.indexOf(part);
		// 各行高度一致，分 P 中心越过相邻行的中线时交换位置，位移量按索引差补偿使行始终跟随指针。
		const pointerOffsetY = dragPointerOffsetY + delta - dragBaseTop;
		const target = clamp(Math.floor(pointerOffsetY / dragRowStride), 0, parts.value.length - 1);
		if (target !== index) arrayMoveItem(parts.value, index, target);
		dragOffsetY.value = delta + (dragStartIndex - target) * dragRowStride;
	}

	/**
	 * 结束拖拽分 P 排序。
	 * @param e - 指针事件。
	 * @param part - 分 P 上传项目。
	 */
	function onPartDragEnd(e: PointerEvent, part: UploadPart) {
		if (draggingPartKey.value !== part.key) return;
		if (e.currentTarget instanceof HTMLElement) e.currentTarget.releasePointerCapture(e.pointerId);
		draggingPartKey.value = undefined;
	}

	/**
	 * 拖拽手柄的键盘排序，Alt 加方向键移动分 P。
	 * @param e - 键盘事件。
	 * @param index - 当前索引值。
	 */
	function onPartHandleKeydown(e: KeyboardEvent, index: number) {
		if (isReadOnly.value) return;
		if (!e.altKey) return;
		if (e.key === "ArrowUp" && index > 0) {
			arrayMoveItem(parts.value, index, index - 1);
			e.preventDefault();
		} else if (e.key === "ArrowDown" && index < parts.value.length - 1) {
			arrayMoveItem(parts.value, index, index + 1);
			e.preventDefault();
		}
	}

	/**
	 * 读取本地视频的元数据时长。
	 * @param file - 对应分 P 的本地文件。
	 * @returns 毫秒时长，浏览器无法读取元数据时返回 1000。
	 */
	function readVideoDurationMs(file?: File): Promise<number> {
		if (!file) return Promise.resolve(1000);
		const video = document.createElement("video");
		const source = URL.createObjectURL(file);
		video.preload = "metadata";

		return new Promise(resolve => {
			const timeout = setTimeout(() => finish(), 5000);

			function finish() {
				clearTimeout(timeout);
				const seconds = video.duration;
				video.onloadedmetadata = null;
				video.onerror = null;
				video.removeAttribute("src");
				video.load();
				URL.revokeObjectURL(source);
				resolve(Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds * 1000)) : 1000);
			}

			video.onloadedmetadata = finish;
			video.onerror = finish;
			video.src = source;
		});
	}

	/**
	 * 提交视频（确认投稿）
	 */
	async function commitVideo() {
		if (isCommitButtonLoading.value || submittedVideoId.value !== undefined) return;
		if (!uploadComplete.value) {
			useToast(t("toast.upload_not_completed"), "error");
			return;
		}
		const uid = useSelfUserInfoStore().userInfo.uid;
		if (!uid) {
			useToast(t("toast.upload_must_logged_in"), "error");
			return;
		}
		if (!title.value) {
			useToast(t("validation.required.title"), "error");
			return;
		}
		if (!descriptionEditor.value?.validate()) {
			useToast(t("validation.required.description"), "error");
			return;
		}
		if (!category.value) {
			useToast(t("validation.required.category"), "error");
			return;
		}

		if (parts.value.length === 0) {
			useToast(t("toast.upload_file_not_found"), "error");
			return;
		}

		const submittedParts = [...parts.value];
		const videoPart: UploadVideoRequestDto["videoPart"] = [];
		for (const [index, part] of submittedParts.entries()) {
			const assetId = part.result && "assetId" in part.result ? part.result.assetId : part.assetId;
			if (!assetId) {
				useToast(t("toast.upload_not_completed"), "error");
				return;
			}
			videoPart.push({
				id: index,
				videoPartTitle: part.title.trim() || part.file?.name || "",
				assetId,
			});
		}

		const uploadVideoRequest: Omit<UploadVideoRequestDto, "duration"> = {
			videoPart,
			title: title.value,
			image: isNetworkImage.value ? thumbnailUrl.value : "default", // 没上传封面时使用后端默认封面 // TODO: 自动获取视频截图作为封面
			uploaderId: uid,
			description: description.value,
			videoCategory: category.value,
			copyright: copyright.value,
			originalAuthor: originalAuthor.value,
			originalLink: originalLink.value,
			pushToFeed: pushToFeed.value,
			ensureOriginal: ensureOriginal.value,
			videoTagList: tags ? [...tags.values()] : [],
		};
		isCommitButtonLoading.value = true;
		// 请求异常不代表投稿未落库：网络超时或网关错误可能发生在服务端写入成功之后；COS 素材由后端幂等绑定，允许用户重试并取得同一个 KVID。
		try {
			const durations = await Promise.all(submittedParts.map(part => readVideoDurationMs(part.file)));
			const duration = durations.reduce((total, duration) => total + duration, 0);
			const commitVideoResult = await api.video.commitVideo({ ...uploadVideoRequest, duration });
			const videoId = commitVideoResult?.videoId;
			if (!commitVideoResult?.success || !videoId) {
				useToast(t("toast.upload_failed"), "error");
				console.error("ERROR", "Video submission failed:", commitVideoResult);
				return;
			}
			submittedVideoId.value = videoId;
			for (const [index, part] of submittedParts.entries()) {
				const assetId = videoPart[index].assetId;
				if (part.file && assetId) clearR2UploadSession(part.file, assetId);
			}
			try {
				console.info("INFO", `视频投稿成功, KVID: ${videoId}`);
				showConfetti(); // 显示五彩纸屑。
				useToast(t("toast.submitted_pending_review"), "success");
				emits("submitted", videoId);
			} catch (error) {
				console.error("ERROR", "Video post-submit notification failed:", error);
			} finally {
				isCommitButtonLoading.value = false;
			}
		} catch (error) {
			useToast(t("toast.upload_failed"), "error");
			console.error("ERROR", "Video submission failed:", error);
		} finally {
			if (submittedVideoId.value === undefined) isCommitButtonLoading.value = false;
		}
	}

	/**
	 * 编辑视频信息（提交修改）
	 */
	async function editVideo() {
		if (isCommitButtonLoading.value || isDiscardingRevision.value || isDeletingVideo.value || isReadOnly.value) return;
		const reviewVersion = videoDetails.value?.reviewVersion;
		if (!props.isEditing || reviewVersion === undefined) return;
		if (!uploadComplete.value) {
			useToast(t("toast.upload_not_completed"), "error");
			return;
		}
		if (!title.value) {
			useToast(t("validation.required.title"), "error");
			return;
		}
		if (!descriptionEditor.value?.validate()) {
			useToast(t("validation.required.description"), "error");
			return;
		}
		if (!category.value) {
			useToast(t("validation.required.category"), "error");
			return;
		}

		// 移除已过审的既有分 P 会立即影响公开稿件，保存前需要用户确认。
		const removedPublishedParts = initialPublishedPartKeys.some(key =>
			!parts.value.some(part => part.key === key),
		);
		if (removedPublishedParts && !confirm(t("confirm.remove_published_parts"))) return;

		const editVideoPayload: Omit<EditVideoRequestDto, "requestId"> = {
			videoId: props.kvid,
			reviewVersion,
			videoPart: parts.value.map(part => ({
				partId: part.partId,
				videoPartTitle: part.title.trim() || part.file?.name || "",
				...part.file || !part.partId ? part.result : undefined,
			})),
			title: title.value,
			image: isNetworkImage.value ? thumbnailUrl.value : "default", // 没上传封面时使用后端默认封面 // TODO: 自动获取视频截图作为封面
			description: description.value,
			videoCategory: category.value,
			copyright: copyright.value,
			originalAuthor: originalAuthor.value,
			originalLink: originalLink.value,
			pushToFeed: pushToFeed.value,
			ensureOriginal: ensureOriginal.value,
			videoTagList: tags ? [...tags.values()] : [],
		};
		const payload = JSON.stringify(editVideoPayload);
		if (lastEditRequest?.payload !== payload)
			lastEditRequest = { payload, requestId: crypto.randomUUID() };
		isCommitButtonLoading.value = true;
		try {
			const result = await api.video.editVideo({ ...editVideoPayload, requestId: lastEditRequest.requestId });
			if (!result?.success) {
				if (!await handleReviewConflict(result?.code)) {
					const message = result?.code === "MINIMUM_PART_COUNT" ? "video_review.minimum_parts" : "toast.edit_failed";
					useToast(t(message), "error");
				}
				return;
			}
			if (reviewStatus.value === "rejected" && result.reviewVersion === reviewVersion) {
				useToast(t("video_review.change_before_resubmitting"), "warning");
				return;
			}
			useToast(t(reviewStatus.value === "rejected" ? "video_review.resubmitted" : "video_review.saved"), "success");
			await navigate("/contents-management/upload");
		} catch (error) {
			useToast(t("toast.edit_failed"), "error");
			console.error("ERROR", "Video edit failed:", error);
		} finally {
			isCommitButtonLoading.value = false;
		}
	}

	/**
	 * 用户在修改版权选项时，清理其反向对应的版权设置的相关信息。例如，用户在选择为「原创」时，清理“原作者名”和“原视频地址”数据，用户在选择为「搬运」时，将“我声明为原创”取消勾选
	 * @param copyright - 版权选项
	 */
	function clearCopyrightData(copyright: Copyright) {
		if (copyright === "original") {
			originalAuthor.value = "";
			originalLink.value = "";
		} else
			ensureOriginal.value = false;
	}

	/**
	 * 显示标签的上下文工具栏。
	 * @param key - 标签键名。
	 * @param tag - 标签内容。
	 * @param e - 鼠标事件。
	 */
	function showContextualToolbar(key: number, tag: string, e: MouseEvent) {
		if (isReadOnly.value || !tag) return;
		if ((e.currentTarget as HTMLSpanElement).querySelector(".text-box:focus")) return;
		reshowContextualToolbar();
		if (hoveredTagContent.value?.[0] === key && hoveredTagContent.value?.[1] === tag) return;
		hoveredTagContent.value = [key, tag];
		hideExceptMe.value = true;
		useEvent("component:hideAllContextualToolbar");
		hideExceptMe.value = false;
		contextualToolbar.value = [e, "top", 0];
	}

	/**
	 * 隐藏标签的上下文工具栏。
	 */
	function hideContextualToolbar() {
		hideTimeoutId.value = setTimeout(() => {
			contextualToolbar.value = undefined;
			hoveredTagContent.value = undefined;
		}, 100);
	}

	/**
	 * 鼠标移入区域，取消自动隐藏。
	 */
	function reshowContextualToolbar() {
		clearTimeout(hideTimeoutId.value);
	}

	/**
	 * 从视频 TAG 列表中移除一个 TAG（注意，此时 TAG 列表没有传递给后端数据库存储）
	 * @param tagId - TAG 编号
	 */
	function removeTag(tagId: number) {
		if (!isReadOnly.value) tags.delete(tagId);
		hideContextualToolbar();
	}

	/**
	 * 视频简介更新事件的处理函数
	 * @param contentJson - 更新后的视频简介内容（JSONContent 格式）
	 * @param _contentText - 更新后的视频简介内容（纯文本格式）
	 */
	function handleUpdateDescription(contentJson: JSONContent, _contentText: string) {
		if (!isReadOnly.value) description.value = JSON.stringify(contentJson);
	}

	/**
	 * 读取当前用户的稿件，不改动正在编辑的表单。
	 * @returns 创作者稿件详情。
	 */
	async function fetchCreatorDetails(): Promise<CreatorVideo | undefined> {
		if (!props.isEditing || props.kvid <= 0) return;
		try {
			const response = await api.video.uploaderGetVideoByKvid({ videoId: props.kvid }, headerCookie);
			if (response?.success) return response.video;
		} catch (error) {
			console.error("ERROR", "Failed to fetch video info for uploader:", error);
		}
	}

	/**
	 * 把线上或拟用元数据填入表单。
	 * @param metadata - 要载入的元数据。
	 */
	function loadMetadata(metadata: CreatorVideo | NonNullable<CreatorVideo["pendingRevision"]>) {
		copyright.value = metadata.copyright as Copyright;
		title.value = metadata.title;
		category.value = metadata.videoCategory;
		originalAuthor.value = metadata.originalAuthor ?? "";
		originalLink.value = metadata.originalLink ?? "";
		pushToFeed.value = metadata.pushToFeed;
		ensureOriginal.value = metadata.ensureOriginal;
		thumbnailUrl.value = metadata.image || BASE_THUMBNAIL_URL;
		setCoverPreview();
		tags.clear();
		for (const tag of metadata.videoTagList)
			tags.set(tag.tagId, tag);
		description.value = metadata.description || "";
		formVersion.value++;
	}

	/**
	 * 载入指定审核版本的稿件并重置编辑表单。
	 * @param details - 已授权返回的创作者详情。
	 */
	function loadCreatorDetails(details: CreatorVideo) {
		for (const part of parts.value) {
			part.removed = true;
			part.uploader?.abort();
		}
		videoDetails.value = details;
		latestVideoDetails.value = undefined;
		reviewConflict.value = false;
		conflictCode.value = undefined;
		previewRequest.value = undefined;
		loadMetadata(details.isLocked ? details : details.pendingRevision ?? details);
		parts.value = details.videoPart.map(part => {
			const savedResult = part.assetId ? { assetId: part.assetId } : { link: part.link };
			return {
				key: `part-${nextPartKey++}`,
				partId: part.partId,
				title: part.videoPartTitle,
				state: "queued",
				progress: 100,
				result: savedResult,
				savedResult,
				existing: true,
				review: part,
			};
		});
		initialPublishedPartKeys = details.reviewStatus === "approved" ?
			parts.value.filter(part => part.review?.reviewStatus === "approved" || part.review?.reviewStatus === undefined && part.review?.pendingReview !== true)
				.map(part => part.key) :
			[];
	}

	/** 查看服务端当前状态，保留用户在表单中的输入和已选择的素材。 */
	async function refreshReviewStatus() {
		if (isCheckingStatus.value) return;
		isCheckingStatus.value = true;
		try {
			const latest = await fetchCreatorDetails();
			if (!latest) {
				useToast(t("video_review.load_failed"), "error");
				return;
			}
			if (!videoDetails.value) {
				loadCreatorDetails(latest);
				return;
			}
			latestVideoDetails.value = latest;
			if (latest.reviewVersion !== videoDetails.value.reviewVersion) {
				markReviewConflict(latest.isLocked ? "VIDEO_LOCKED" : "VERSION_CONFLICT");
				return;
			}
			const latestParts = new Map(latest.videoPart.map(part => [part.partId, part]));
			for (const part of parts.value)
				if (part.partId) part.review = latestParts.get(part.partId) ?? part.review;
		} finally {
			isCheckingStatus.value = false;
		}
	}

	/**
	 * 停止旧版本的写操作。
	 * @param code - 后端返回的失败原因。
	 */
	function markReviewConflict(code: string) {
		conflictCode.value = code;
		reviewConflict.value = true;
		isCoverCropperOpen.value = false;
		contextualToolbar.value = undefined;
		flyoutTag.value = undefined;
		previewRequest.value = undefined;
	}

	/**
	 * 停止旧版本写入并查看稿件当前状态。
	 * @param code - 后端返回的失败原因。
	 * @returns 是否为稿件状态冲突？
	 */
	async function handleReviewConflict(code?: string) {
		if (code !== "VERSION_CONFLICT" && code !== "VIDEO_LOCKED" && code !== "VIDEO_DELETED") return false;
		markReviewConflict(code);
		await refreshReviewStatus();
		return true;
	}

	/** 经确认后以最新服务端内容替换旧版表单。 */
	async function reloadEditor() {
		if (!confirm(t("video_review.confirm_reload"))) return;
		const latest = await fetchCreatorDetails();
		if (latest)
			loadCreatorDetails(latest);
		else
			useToast(t("video_review.load_failed"), "error");
	}

	/**
	 * 预览本人非公开分 P 或待审换源。
	 * @param part - 要预览的分 P。
	 * @param slot - 线上或修订素材槽位。
	 */
	function openPreview(part: UploadPart, slot: SelfVideoPreviewSlot) {
		if (!props.isEditing || !part.partId || isReadOnly.value || videoDetails.value?.reviewVersion === undefined) return;
		previewRequest.value = { videoId: props.kvid, partId: part.partId, slot, reviewVersion: videoDetails.value.reviewVersion };
	}

	/**
	 * 格式化分 P 的打回理由。
	 * @param part - 已保存的分 P。
	 * @returns 本地化理由和审核员补充说明。
	 */
	function partRejectionReasons(part: UploadPart) {
		return formatReviewReason({
			reasonCodes: part.review?.rejectReasonCodes,
			reasonSnapshot: part.review?.rejectReasonSnapshot,
			reasonDetail: part.review?.rejectReasonDetail,
		});
	}

	/**
	 * 放弃元数据修订或分 P 修订。
	 * @param part - 修订的目标分 P，省略时为被打回的元数据修订。
	 */
	async function discardRevision(part?: UploadPart) {
		if (!props.isEditing || isReadOnly.value || isCommitButtonLoading.value || isDiscardingRevision.value || isDeletingVideo.value) return;
		const reviewVersion = videoDetails.value?.reviewVersion;
		const pending = part?.review?.pendingTitle || part?.review?.pendingAssetStatus === "pending";
		if (reviewVersion === undefined || part && !part.partId ||
			!confirm(t(pending ? "video_review.confirm_discard_pending_revision" : "video_review.confirm_discard_revision"))) return;
		const key = `${reviewVersion}:${part?.partId ?? "metadata"}`;
		const requestId = discardRequestIds.get(key) ?? crypto.randomUUID();
		discardRequestIds.set(key, requestId);
		isDiscardingRevision.value = true;
		try {
			const result = await api.video.discardSelfVideoRevision({ videoId: props.kvid, reviewVersion, requestId, partId: part?.partId });
			if (!result?.success) {
				if (!await handleReviewConflict(result?.code))
					useToast(t("video_review.discard_failed"), "error");
				return;
			}
			const latest = await fetchCreatorDetails();
			if (!latest || latest.reviewVersion !== (result.reviewVersion ?? reviewVersion + 1)) {
				await handleReviewConflict("VERSION_CONFLICT");
				return;
			}
			videoDetails.value = latest;
			latestVideoDetails.value = undefined;
			if (part)
				part.review = latest.videoPart.find(item => item.partId === part.partId);
			else
				loadMetadata(latest);
		} catch {
			useToast(t("video_review.discard_failed"), "error");
		} finally {
			isDiscardingRevision.value = false;
		}
	}

	/** 确认后删除当前版本的未锁定稿件。 */
	async function deleteEditedVideo() {
		const reviewVersion = videoDetails.value?.reviewVersion;
		if (!props.isEditing || reviewVersion === undefined || isReadOnly.value || isCommitButtonLoading.value ||
			isDiscardingRevision.value || isDeletingVideo.value) return;
		if (!confirm(t("confirm.delete_video.content", [videoDetails.value?.title ?? title.value]))) return;
		if (lastDeleteRequest?.reviewVersion !== reviewVersion)
			lastDeleteRequest = { reviewVersion, requestId: crypto.randomUUID() };
		isDeletingVideo.value = true;
		try {
			const result = await api.video.deleteSelfVideo({ videoId: props.kvid, ...lastDeleteRequest });
			if (!result?.success) {
				if (!await handleReviewConflict(result?.code))
					useToast(t("toast.video_delete_failed"), "error");
				return;
			}
			useToast(t("toast.video_delete_success"), "success");
			await navigate("/contents-management/upload");
		} catch {
			useToast(t("toast.video_delete_failed"), "error");
		} finally {
			isDeletingVideo.value = false;
		}
	}

	if (props.isEditing) {
		const details = await fetchCreatorDetails();
		if (details) loadCreatorDetails(details);
	}

	if ("files" in props)
		watch(() => props.files, files => {
			if (!files || files.length === 0) return;
			const file = files[0];
			const basename = path.fileRoot(file.name);
			title.value = basename;
		}, { immediate: true });

	watch(copyright, copyright => clearCopyrightData(copyright));

	/**
	 * 组件加载后把初始文件复制进分 P 列表并开始排队上传。
	 */
	onMounted(() => {
		if ("files" in props && !props.isEditing && props.files) {
			for (const file of props.files) addPart(file);
			processQueue();
		}
	});
	onBeforeUnmount(() => {
		disposed = true;
		for (const part of parts.value) {
			part.removed = true;
			part.uploader?.abort();
		}
		setCoverPreview();
	});

	const [onContentEnter, onContentLeave] = simpleAnimateSize("height", 500, eases.easeInOutSmooth);
</script>

<template>
	<div class="container">
		<div v-if="props.isEditing" class="review-notices">
			<InfoBar v-if="!videoDetails" type="warning">{{ $t("video_review.load_failed") }}</InfoBar>
			<InfoBar
				v-else-if="visibleVideoDetails?.isLocked || conflictCode === 'VIDEO_LOCKED'"
				type="warning"
				:title="$t('video_status.locked')"
			>
				{{ $t("video_review.locked_message") }}
				<span v-if="visibleVideoDetails?.lockReason" class="reason-line">{{ visibleVideoDetails.lockReason }}</span>
			</InfoBar>
			<InfoBar v-else-if="reviewStatus === 'rejected'" type="warning" :title="$t('video_status.rejected')">
				{{ $t("video_review.resubmit_all_message") }}
				<span v-for="(reason, index) in videoRejectionReasons" :key="index" class="reason-line">{{ reason }}</span>
			</InfoBar>
			<InfoBar v-else-if="reviewStatus === 'pending'">{{ $t("video_review.pending_message") }}</InfoBar>
			<InfoBar v-else-if="reviewStatus === 'approved'">{{ $t("video_review.revision_message") }}</InfoBar>
			<InfoBar v-if="visibleVideoDetails?.hasFailedReviewAsset" type="warning">{{ $t("video_review.failed_message") }}</InfoBar>
			<InfoBar v-if="metadataRevision" :type="metadataRevision.status === 'rejected' ? 'warning' : 'info'">
				{{ $t(metadataRevision.status === "rejected" ? "video_status.revision_rejected" : "video_status.revision_pending") }}
				<span v-for="(reason, index) in revisionReasons" :key="index" class="reason-line">{{ reason }}</span>
			</InfoBar>
			<Button
				v-if="metadataRevision?.status === 'rejected' && !isReadOnly"
				:disabled="isDiscardingRevision || isCommitButtonLoading || isDeletingVideo"
				@click="discardRevision()"
			>{{ $t("video_review.discard_revision") }}</Button>
			<div v-if="reviewConflict" class="review-notices" role="alert">
				<InfoBar type="warning">{{ $t("video_review.conflict") }}</InfoBar>
				<div class="review-actions">
					<Button :disabled="isCheckingStatus" @click="refreshReviewStatus">{{ $t("video_review.refresh_status") }}</Button>
					<Button @click="reloadEditor">{{ $t("video_review.reload_details") }}</Button>
				</div>
			</div>
			<Button v-else :disabled="isCheckingStatus" @click="refreshReviewStatus">{{ $t("video_review.refresh_status") }}</Button>
		</div>

		<Modal v-model="isPreviewOpen" :title="$t('video_review.preview')" hideFooter>
			<CreatorVideoPreview
				v-if="previewRequest"
				:key="`${previewRequest.partId}:${previewRequest.slot}:${previewRequest.reviewVersion}`"
				:request="previewRequest"
			/>
		</Modal>

		<Modal v-model="isCoverCropperOpen" :title="$t('select_cover')">
			<div class="cover-cropper">
				<ImageCropper
					ref="cropper"
					:image="thumbnailBlob"
					:fixed="true"
					:fixedNumber="[16, 9]"
					:full="true"
					:centerBox="true"
					:infoTrue="true"
					:mode="'cover'"
				/>
			</div>
			<template #footer-right>
				<Button class="secondary" @click="isCoverCropperOpen = false">{{ $t("step.cancel") }}</Button>
				<Button :loading="isUploadingCover" :disabled="isUploadingCover || isReadOnly" @click="handleSubmitCoverImage">{{ $t("upload.title") }}</Button>
			</template>
		</Modal>

		<div v-if="!props.isEditing || videoDetails" class="card-container">
			<input
				ref="thumbnailInput"
				hidden
				type="file"
				accept="image/*"
				:disabled="isReadOnly"
				@change="onChangeThumbnail"
			/>

			<div class="toolbox-card left">
				<div v-ripple class="cover" :class="{ 'read-only': isReadOnly }" @click="!isReadOnly && thumbnailInput?.click()">
					<div v-if="!isReadOnly" class="mask">{{ $t("select_cover") }}</div>
					<img
						v-if="coverPreviewUrl"
						:src="coverPreviewUrl"
						:width="350"
						alt="thumbnail"
						:draggable="false"
					/>
					<NuxtImg
						v-else
						:provider
						:src="thumbnailUrl"
						:width="350"
						alt="thumbnail"
						:draggable="false"
					/>
				</div>

				<Button v-if="!isReadOnly" icon="disambig">{{ $t("associate_existing") }}</Button>

				<p v-if="isReadOnly">{{ $t(copyright === "original" ? "original" : "repost") }}</p>
				<Segmented v-else v-model="copyright">
					<SegmentedItem id="original" icon="fact_check">{{ $t("original") }}</SegmentedItem>
					<SegmentedItem id="repost" icon="local_shipping">{{ $t("repost") }}</SegmentedItem>
				</Segmented>

				<Contents class="repost-options">
					<Transition mode="out-in" @enter="onContentEnter" @leave="onContentLeave">
						<div v-if="copyright === 'original'">
							<section>
								<Checkbox v-model:single="ensureOriginal" :readonly="isReadOnly">{{ $t("ensure_original") }}</Checkbox>
							</section>
						</div>
						<div v-else-if="copyright === 'repost'">
							<section>
								<Subheader icon="person">{{ $t("original_author") }}</Subheader>
								<TextBox v-model="originalAuthor" :readonly="isReadOnly" :hideClearAll="isReadOnly" required />
							</section>

							<section>
								<Subheader icon="link">{{ $t("original_link") }}</Subheader>
								<TextBox v-model="originalLink" :readonly="isReadOnly" :hideClearAll="isReadOnly" required />
							</section>
						</div>
					</Transition>
				</Contents>
			</div>

			<div class="center">
				<div
					class="parts-card toolbox-card"
					:class="{ dragover: partsDragover }"
					@dragover.stop.prevent="partsDragover = !isReadOnly"
					@dragenter.stop.prevent="partsDragover = !isReadOnly"
					@dragleave.stop.prevent="partsDragover = false"
					@dragend.stop.prevent="partsDragover = false"
					@drop.stop.prevent="onDropPartFiles"
				>
					<!-- 在这里上传和管理分 P -->
					<div ref="partsListElement" class="part-list">
						<TransitionGroup name="part-rows">
							<div
								v-for="(part, index) in parts"
								:key="part.key"
								class="part-row"
								:class="{ dragging: part.key === draggingPartKey }"
								:style="part.key === draggingPartKey ? { translate: `0 ${dragOffsetY}px` } : undefined"
							>
								<button
									type="button"
									class="part-handle"
									:aria-label="$t('drag_to_reorder')"
									:disabled="isReadOnly"
									@pointerdown="(e: PointerEvent) => onPartDragStart(e, part, index)"
									@pointermove="(e: PointerEvent) => onPartDragMove(e, part)"
									@pointerup="(e: PointerEvent) => onPartDragEnd(e, part)"
									@pointercancel="(e: PointerEvent) => onPartDragEnd(e, part)"
									@keydown="(e: KeyboardEvent) => onPartHandleKeydown(e, index)"
								>
									<Icon name="draft" class="part-file-icon" />
									<span class="part-number">{{ index + 1 }}</span>
								</button>
								<div class="part-main">
									<div class="part-title">
										<TextBox v-model="part.title" :readonly="isReadOnly" hideClearAll />
										<span v-if="part.review?.reviewStatus === 'rejected'" class="part-pending-badge force-color red">{{ $t("video_status.rejected") }}</span>
										<span v-else-if="part.review?.reviewStatus === 'pending' || part.review?.pendingReview" class="part-pending-badge force-color yellow">{{ $t("video_status.under_review") }}</span>
									</div>
									<span v-if="part.review?.pendingTitle" class="reason-line">{{ $t("video_review.pending_part_title", [part.review.pendingTitle]) }}</span>
									<div class="part-progress-row">
										<ProgressBar class="part-progress" :value="part.state === 'requesting' || part.state === 'confirming' ? undefined : part.progress" />
										<span
											v-tooltip:bottom="part.state === 'failed' ? part.errorMessage : undefined"
											class="part-status"
											:class="part.state"
											role="status"
										>
											<Icon v-if="part.state === 'queued'" name="check" />
											<Icon v-else-if="part.state === 'failed'" name="error" />
											<span>{{ getPartStatusText(part) }}</span>
										</span>
									</div>
									<span v-if="part.review?.processingState === 'failed' || part.review?.pendingProcessingState === 'failed'" class="reason-line">
										{{ $t("video_review.failed_message") }}
									</span>
									<span v-for="(reason, reasonIndex) in partRejectionReasons(part)" :key="`part-${reasonIndex}`" class="reason-line">{{ reason }}</span>
									<div v-if="part.review?.pendingAssetStatus" class="part-revision">
										<span
											class="part-pending-badge force-color"
											:class="part.review.pendingAssetStatus === 'rejected' ? 'red' : 'yellow'"
										>{{ $t(part.review.pendingAssetStatus === "rejected" ? "video_review.source_rejected" : "video_review.source_under_review") }}</span>
										<span v-for="(reason, reasonIndex) in formatReviewReason(part.review.pendingAssetReason)" :key="reasonIndex" class="reason-line">{{ reason }}</span>
									</div>
									<div v-if="part.partId" class="review-actions">
										<Button
											v-if="!isReadOnly && (reviewStatus !== 'approved' || part.review?.reviewStatus !== 'approved')"
											:disabled="part.review?.processingState !== undefined && part.review.processingState !== 'ready'"
											@click="openPreview(part, 'current')"
										>{{ $t("video_review.preview") }}</Button>
										<Button
											v-if="!isReadOnly && part.review?.pendingAssetId"
											:disabled="part.review.pendingProcessingState !== undefined && part.review.pendingProcessingState !== 'ready'"
											@click="openPreview(part, 'pending')"
										>{{ $t("video_review.preview_replacement") }}</Button>
										<Button
											v-if="!isReadOnly && (part.review?.pendingTitle || part.review?.pendingAssetStatus)"
											:disabled="isDiscardingRevision || isCommitButtonLoading || isDeletingVideo"
											@click="discardRevision(part)"
										>{{ $t(part.review?.pendingTitle ? "video_review.discard_revision" : "video_review.discard_replacement") }}</Button>
										<Button
											v-if="!isReadOnly && part.file"
											@click="cancelPartSource(part)"
										>{{ $t("step.cancel") }}</Button>
									</div>
								</div>
								<div v-if="!isReadOnly" class="part-actions">
									<SoftButton
										v-if="part.partId"
										v-tooltip:bottom="$t('video_review.replace_source')"
										icon="sync"
										@click="choosePartSource(part)"
									/>
									<SoftButton
										v-if="part.state === 'failed'"
										v-tooltip:bottom="$t('retry')"
										icon="refresh"
										@click="retryPart(part)"
									/>
									<SoftButton
										v-tooltip:bottom="$t(mustKeepPart(part) ? 'video_review.minimum_parts' : 'remove')"
										icon="close"
										:disabled="mustKeepPart(part)"
										@click="removePart(part)"
									/>
								</div>
							</div>
						</TransitionGroup>
					</div>
					<input
						ref="partFileInput"
						hidden
						type="file"
						multiple
						:disabled="isReadOnly"
						accept="video/*,.mkv"
						@change="onChangePartFiles"
					/>
					<input
						ref="replacePartFileInput"
						hidden
						type="file"
						:disabled="isReadOnly"
						accept="video/*,.mkv"
						@change="replacePartSource"
					/>
					<div v-if="!isReadOnly" v-ripple class="add-part" @click="partFileInput?.click()">
						<Icon name="upload" class="upload-icon" />
						<p>{{ $t("file_picker.choose") }}</p>
					</div>
				</div>

				<div class="toolbox-card">
					<section>
						<Subheader icon="header">{{ $t("title") }}</Subheader>
						<TextBox v-model="title" :readonly="isReadOnly" :hideClearAll="isReadOnly" required />
					</section>

					<section>
						<Subheader icon="category">{{ $t("category.title") }}</Subheader>
						<p v-if="isReadOnly">{{ VIDEO_CATEGORY.get(category) }}</p>
						<ComboBox v-else v-model="category">
							<ComboBoxItem v-for="CATEGORY in VIDEO_CATEGORY" :id="CATEGORY[0]" :key="CATEGORY[0]">
								{{ CATEGORY[1] }}
							</ComboBoxItem>
						</ComboBox>
					</section>

					<section>
						<Subheader icon="tag">{{ $t("tag", 2) }}</Subheader>
						<div class="tags">
							<Tag
								v-for="tag in displayTags"
								:key="tag.tagId"
								:query="{ q: tag.tagId }"
								@mouseenter="(e: MouseEvent) => showContextualToolbar(tag.tagId, tag.mainTagName, e)"
								@mouseleave="hideContextualToolbar"
							>
								<div v-if="tag.tagId >= 0" class="display-tag">
									<div v-if="tag.mainTagName">{{ tag.mainTagName }}</div>
									<div v-if="tag.originTagName" class="original-tag-name">{{ tag.originTagName }}</div>
								</div>
							</Tag>
							<Tag v-if="!isReadOnly" key="add-tag-button" class="add-tag" :checkable="false" @click="(e: MouseEvent) => flyoutTag = [e, 'y']">
								<Icon name="add" />
							</Tag>
						</div>
					</section>

					<FlyoutTag v-model="flyoutTag" v-model:tags="tags" />

					<Flyout
						v-model="contextualToolbar"
						noPadding
						class="contextual-toolbar"
						@mouseenter="reshowContextualToolbar"
						@mouseleave="hideContextualToolbar"
					>
						<Button icon="close" @click="removeTag(hoveredTagContent![0])">{{ $t("delete") }}</Button>
					</Flyout>

					<section>
						<Subheader icon="details">{{ $t("description") }}</Subheader>
						<TextEditorRtfReadonly v-if="isReadOnly" :key="formVersion" :contentJsonString="description" />
						<TextEditorRtf
							v-else
							:key="formVersion"
							ref="descriptionEditor"
							:editorFeatures="{
								direct: ['bold', 'italic', 'underline', 'link', 'strike', 'code-block', 'kaomoji', 'video-component'],
								menu: ['heading', 'text-color', 'code', 'blockquote', 'bullet-list', 'ordered-list', 'clear-format'],
							}"
							:editable="true"
							:maxLength="2000"
							:maxContentHeight="240"
							:initialContent="description"
							required
							@update="handleUpdateDescription"
						/>
					</section>

					<ToggleSwitch v-model="pushToFeed" :readonly="isReadOnly" icon="feed">{{ $t("push_to_feed") }}</ToggleSwitch>

					<div v-if="!isReadOnly" class="submit">
						<Button
							v-if="props.isEditing"
							icon="delete"
							severity="danger"
							:loading="isDeletingVideo"
							:disabled="isDeletingVideo || isDiscardingRevision || isCommitButtonLoading"
							@click="deleteEditedVideo"
						>{{ $t("delete") }}</Button>
						<Button
							icon="send"
							:disabled="!uploadComplete || isCommitButtonLoading || isDiscardingRevision || isDeletingVideo || (!props.isEditing && submittedVideoId !== undefined)"
							:loading="!uploadComplete || isCommitButtonLoading || (!props.isEditing && submittedVideoId !== undefined)"
							@click="() => {
								if (props.isEditing)
									editVideo();
								else
									commitVideo();
							}"
						>
							{{ props.isEditing ? $t(reviewStatus === "rejected" ? "video_review.resubmit" : "update") : $t("publish") }}
						</Button>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
	$card-gap: 24px;
	$center-card-padding: $card-gap;
	$section-gap: $card-gap;
	$subheader-gap: 8px;

	.review-notices {
		display: flex;
		flex-direction: column;
		gap: 8px;
		align-items: start;
	}

	.review-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.reason-line {
		display: block;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.card-container {
		display: flex;
		gap: $card-gap;
		align-items: start;
		width: 100%;
		margin-top: 16px;

		@include tablet {
			flex-direction: column;
			align-items: unset;
		}
	}

	.left {
		flex-shrink: 0;
		gap: 16px;
		align-items: center;
		width: unset;
		min-width: 250px;
		padding: 16px;
	}

	.center {
		display: flex;
		flex-direction: column;
		flex-grow: 1;
		gap: $card-gap;
		min-width: 0;
		max-width: 100%;

		.parts-card {
			gap: 12px;

			&.dragover .add-part {
				color: c(accent);
				border-color: c(accent);
			}
		}

		.part-list {
			position: relative;
			display: flex;
			flex-direction: column;
			gap: 12px;
		}

		.part-row {
			display: flex;
			gap: 12px;
			align-items: center;

			&.dragging {
				@include card-shadow;
				z-index: 2;
				background-color: c(surface-color);
				transition: none !important;

				.part-handle {
					cursor: grabbing;
				}
			}

			&.part-rows-move {
				transition: transform 250ms $ease-out-smooth;
			}
		}

		.part-handle {
			position: relative;
			flex-shrink: 0;
			width: 40px;
			height: 48px;
			color: c(accent);
			cursor: grab;
			user-select: none;
			touch-action: none;

			.part-file-icon {
				font-size: 40px;
			}

			.part-number {
				position: absolute;
				inset: 0;
				display: flex;
				justify-content: center;
				align-items: center;
				margin-bottom: -2px;
				font-size: 13px;
				font-weight: bold;
				pointer-events: none;
			}
		}

		.part-main {
			display: flex;
			flex-direction: column;
			flex-grow: 1;
			gap: 6px;
			min-width: 0;
		}

		.part-title {
			display: flex;
			flex-wrap: wrap;
			gap: 8px;
			align-items: center;

			.text-box {
				flex-grow: 1;
			}
		}

		.part-pending-badge {
			@include round-small;
			flex-shrink: 0;
			padding: 2px 8px;
			color: c(accent);
			font-size: 12px;
			font-weight: 500;
			background-color: c(accent-10);

			html.dark & {
				color: c(accent-80);
			}
		}

		.part-revision {
			display: flex;
			flex-direction: column;
			gap: 4px;
			align-items: start;
		}

		.part-progress-row {
			display: flex;
			gap: 8px;
			align-items: center;

			.part-progress {
				flex-grow: 1;
			}
		}

		.part-status {
			display: inline-flex;
			flex-shrink: 0;
			gap: 2px;
			justify-content: end;
			align-items: center;
			min-width: 4em;
			color: c(icon-color);
			font-size: 12px;
			font-variant-numeric: tabular-nums;
			white-space: nowrap;

			.icon {
				font-size: 16px;
			}

			&.queued {
				color: c(accent);
			}

			&.failed {
				color: c(red);
			}
		}

		.part-actions {
			display: flex;
			flex-shrink: 0;
			justify-content: end;
			align-items: center;
		}

		.add-part {
			@include flex-center;
			@include round-large;
			position: relative;
			gap: 8px;
			min-height: 48px;
			overflow: clip;
			color: c(icon-color);
			border: 1px dashed c(icon-color);
			cursor: pointer;

			.upload-icon {
				font-size: 20px;
			}
		}

		.toolbox-card {
			min-width: 0;
			max-width: 100%;
			padding: $center-card-padding;
		}
	}

	section {
		display: flex;
		flex-direction: column;
		gap: $subheader-gap;
	}

	.cover {
		@include round-small;
		position: relative;
		width: 300px !important;
		aspect-ratio: 16 / 9;
		background-color: c(gray-20);
		cursor: pointer;

		&.read-only {
			cursor: default;
		}

		.mask {
			@include square(100%);
			@include flex-center;
			position: absolute;
			z-index: 5 !important;
			color: white;
			background-color: c(black, 30%);
			opacity: 0;
			pointer-events: none;
		}

		&:not(.read-only):any-hover {
			.mask {
				opacity: 1;
			}

			img {
				scale: 115%;
				filter: brightness(0.75) blur(2px);
			}
		}

		&:not(:any-hover) img {
			transition-duration: 1s;
		}

		img {
			width: 100%;
			aspect-ratio: 16 / 9;
			object-fit: cover;

			&:not([src]) {
				visibility: hidden;
			}
		}

		:deep(.ripple-circle) {
			z-index: 4;
		}
	}

	.repost-options > * {
		display: flex;
		flex-direction: column;
		gap: $section-gap;
		width: 100%;

		&.v-enter-active,
		&.v-leave-active {
			overflow: clip;
		}
	}

	.left > *,
	.left > .left-1 > * {
		width: 100%;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;

		.add-tag {
			aspect-ratio: 1 / 1;
			padding: 6px;
			color: c(icon-color);
			font-size: 18px;
		}
	}

	.toggle-switch {
		margin-right: 2px;
		color: c(icon-color);
	}

	.submit {
		display: flex;
		gap: 8px;
		justify-content: end;
	}

	.cover-cropper {
		width: 520px;
		height: 350px;
		// @include square(350px, true);

		@media (width <= 450px) {
			--size: 80dvw;
			// 对于图片切割器，不建议使用响应式，因为切割器内部被切割的图片不会随之改变尺寸，但考虑到极端小尺寸的适配问题，且在上传图片时浏览器宽度发生剧烈变化的概率较小，故保留本功能。
		}
	}

	.display-tag {
		display: flex;
		flex-flow: row wrap;
		gap: 0.5em;

		.original-tag-name {
			color: c(text-color, 50%);
		}
	}

	.contextual-toolbar {
		button {
			--appearance: tertiary;
		}
	}
</style>
