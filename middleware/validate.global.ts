import { httpResponseStatusCodes } from "helpers/http-status";

const MEDIA_INFO_MODULE_WASM = "MediaInfoModule.wasm";
// const navigate = (path: string) => navigateTo(useLocalePath()(path));

export default defineNuxtRouteMiddleware(async (to, from) => {
	if (environment.client && environment.development)
		console.log("to", to, "\nfrom", from, "\nrouteBaseName(to)", useNuxtApp().$routeBaseName(to));

	if (environment.client)
		document.getElementById(STOP_TRANSITION_ID)?.remove();

	const routePath = getRoutePath({ route: to });
	const routeSlug = getLocaleRouteSlug(to), prevRouteSlug = getLocaleRouteSlug(from);
	const appSettingsStore = useAppSettingsStore();
	const settingPageId = currentSettingsPage(routeSlug);
	if (routeSlug[0] === "settings" && prevRouteSlug[0] !== "settings")
		appSettingsStore.exitSettingRoute = "/" + getRoutePath({ route: from });
	if (routePath === "settings")
		return navigate("/settings/" + appSettingsStore.lastSettingPage);
	if (settingPageId) {
		if (settingPageId === "exit")
			return navigate(appSettingsStore.getExitSettingRoute);
		appSettingsStore.lastSettingPage = settingPageId;
		return;
	}
	if (routeSlug[0] === "video") {
		const checkKvidResult = await checkKvid(routeSlug[1]);
		if (checkKvidResult === true) { // `checkKvidResult === true` is necessary!
			if (!routeSlug[1] || routeSlug.length >= 3 && !to.name)
				return navigate(`/video/${routeSlug[1]}`);
		} else
			throw createError({ status: 404, data: { type: "video" } });
	}
	if (routeSlug[0] === "user") {
		if (!routeSlug[1]) {
			// 无有效提示时保留 /user，由客户端拿到真实会话后定位主页。
			const uid = useSelfUserInfoStore().displayUser?.uid;
			if (uid !== undefined) return navigate(`/user/${uid}`);
			return;
		}
		const uid = Number(routeSlug[1]);
		if (!/^\d+$/.test(routeSlug[1]) || !Number.isSafeInteger(uid))
			throw createError({ status: 404, data: { type: "user" } });
		// /user/exists 不接受 UID 0，由主页的公开资料请求判断是否存在。
		const nuxtApp = useNuxtApp();
		if (uid !== 0 && !(environment.client && nuxtApp.isHydrating && nuxtApp.payload.serverRendered)) {
			const { success, exists } = await api.user.userExistsCheckByUID({ uid });
			if (!success || !exists) throw createError({ status: 404, data: { type: "user" } });
		}
		if (routeSlug.length >= 3 && !to.name)
			return navigate(`/user/${uid}`);
	}
	if (routeSlug.at(-1) === MEDIA_INFO_MODULE_WASM)
		return navigateTo(`/${MEDIA_INFO_MODULE_WASM}`);
	if (routeSlug[0] === "error") {
		const routeNumber = +routeSlug[1];
		if (routeSlug[1] === "") // 论空字符串被转换成 0 ……
			return;
		if (routeNumber === 404)
			return;
		if (routeNumber === 601)
			return navigateTo("/unsupported");
		if (routeNumber === 233)
			return abortNavigation({
				statusCode: 233,
				message: "乐",
			});
		if (Number.isFinite(routeNumber)) // 测试，如果输入的路由是数字就可以触发对应数字的错误代码。
			// 谨记千万不要使用 isFinite 而是使用 Number.isFinite，众所周知 "" == 0 ……
			return abortNavigation({
				statusCode: routeNumber,
				message: httpResponseStatusCodes[routeNumber],
			});
	}
});

/**
 * 检查 KVID 是否存在？
 * @param kvidString - URL 中的 KVID 字符。
 * @returns 存在返回 true，否则返回一个 Error。
 */
async function checkKvid(kvidString: string): Promise<true | Error> {
	try {
		const match = kvidString.match(/(\d+)/);
		if (match) {
			const kvidBigInt = BigInt(match[0]);
			const kvidNumber = Number(kvidBigInt);
			if (kvidNumber.toString().includes("e")) return new Error(`你输入的 KVID: ${kvidNumber} 超出琪露诺能理解的数值范围`);
			const getVideoByKvidRequest: CheckVideoExistRequestDto = {
				videoId: kvidNumber,
			};
			const videoInfoResult = await api.video.checkVideoExistByKvid(getVideoByKvidRequest);
			if (videoInfoResult.success && videoInfoResult.exist)
				return true;
			else
				return new Error("你输入的 KVID 不存在");
		} else
			return new Error("请输入 KVID");
	} catch (e) {
		return new Error("你输入的 KVID 不合法");
	}
}
