type SelfUserInfo = NonNullable<GetSelfUserInfoByUuidResponseDto["result"]>;

export const useSelfUserInfoStore = defineStore("user-info", () => {
	const appSettings = useAppSettingsStore();
	/** 仅供首屏展示，不能用于判断权限。 */
	const bootstrapUser = ref<Pick<SelfUserInfo, "uid" | "avatar" | "userNickname">>();
	/** 只有客户端通过会话验证后才能写入本人资料。 */
	const userInfo = ref<SelfUserInfo>({});
	const isLoggedIn = computed(() => userInfo.value.uid !== undefined);
	const displayUser = computed(() => isLoggedIn.value ? userInfo.value : bootstrapUser.value);
	/** 是否已确认登录或游客状态？ */
	const isSessionChecked = ref(false);
	/** 首次验证是否因临时错误失败？ */
	const sessionFailed = ref(false);
	const tempHideAvatarFromSidebar = ref(false);

	// 每个应用实例独立持有请求，切换账号或登出时中止旧请求，包括会更新 Cookie 的本人资料请求。
	let session = new AbortController();
	let pending: Promise<boolean> | undefined;

	function clearUser() {
		tempHideAvatarFromSidebar.value = false;
		bootstrapUser.value = undefined;
		userInfo.value = {};
		appSettings.authenticatorType = "none";
		isSessionChecked.value = true;
	}

	async function loadSession(signal: AbortSignal) {
		const check = await api.user.checkUserToken();
		if (signal.aborted) return false;
		if (check.userTokenOk === false) {
			clearUser();
			return false;
		}
		if (!check.success || !check.userTokenOk) return false;

		const { success, result } = await api.user.getSelfUserInfo(signal);
		if (signal.aborted) return false;
		if (!success || !result || result.uid === undefined || !Number.isSafeInteger(result.uid) || result.uid < 0) {
			// 后端可能随失败响应清除 Cookie，只有确认凭据失效才清空本地会话。
			const retry = await api.user.checkUserToken();
			if (!signal.aborted && retry.userTokenOk === false) clearUser();
			return false;
		}

		userInfo.value = result;
		bootstrapUser.value = undefined;
		appSettings.authenticatorType = result.authenticatorType || "none";
		isSessionChecked.value = true;
		return true;
	}

	/**
	 * 同一会话并发刷新时共用一次查询。
	 * @returns 是否已取得当前会话的本人资料？
	 */
	function refreshSession() {
		if (environment.server || session.signal.aborted) return Promise.resolve(false);
		if (pending) return pending;
		sessionFailed.value = false;
		const { signal } = session;
		pending = loadSession(signal).catch(() => false).finally(() => {
			if (!signal.aborted) {
				sessionFailed.value = !isSessionChecked.value;
				pending = undefined;
			}
		});
		return pending;
	}

	/**
	 * 登录或注册成功后，旧账号的数据和请求立即失效。
	 * @returns 是否已取得当前会话的本人资料？
	 */
	function startSession() {
		session.abort();
		session = new AbortController();
		pending = undefined;
		clearUser();
		isSessionChecked.value = false;
		return refreshSession();
	}

	/**
	 * 仅在用户主动登出或修改密码后请求清除 Cookie。
	 * @returns 当前会话是否已登出？
	 */
	async function logout() {
		if (session.signal.aborted) return false;
		session.abort();
		const current = session;
		try {
			const { success } = await api.user.userLogout();
			if (!success || current !== session) return false;
			clearUser();
			return true;
		} finally {
			if (current === session) {
				session = new AbortController();
				pending = undefined;
			}
		}
	}

	return { bootstrapUser, userInfo, displayUser, isSessionChecked, sessionFailed, isLoggedIn, tempHideAvatarFromSidebar, refreshSession, startSession, logout };
});
