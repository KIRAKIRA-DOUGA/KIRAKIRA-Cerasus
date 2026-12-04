import { createOperationsGenerator, defineProvider } from "@nuxt/image/runtime";
import { encodeQueryItem, joinURL } from "ufo";
import type { ProviderGetImage } from "./types";

const operationsGenerator = createOperationsGenerator({
	keyMap: {
		width: "w",
		height: "h",
		dpr: "dpr",
		fit: "fit",
		gravity: "g",
		quality: "q",
		format: "f",
		sharpen: "sharpen",
		blur: "blur",
	},
	valueMap: {
		fit: {
			cover: "cover",
			contain: "contain",
			fill: "scale-down",
			outside: "crop",
			inside: "pad",
		},
		gravity: {
			auto: "auto",
			side: "side",
		},
	},
	joinWith: ",",
	formatter: (key: string, val: string) => encodeQueryItem(key, val),
});

const defaultModifiers = {};

// For cloudflare images url format, please refer to: https://developers.cloudflare.com/images/image-resizing/url-format/
const getImage: ProviderGetImage = (src, {
	modifiers = {},
	baseURL = "/",
	accountHash = "",
} = {}) => {
	// COS 封面（含后端 VIDEO_DEFAULT_COVER 配置的默认封面，文件名不一定是素材 ID）直接使用原地址，不走 Cloudflare Images。
	if (/^https:\/\/[\w.-]+(?::\d+)?\/covers\/[\w-]+\.jpg$/.test(src)) return { url: src };
	const mergeModifiers = { ...defaultModifiers, ...modifiers };
	const operations = operationsGenerator(mergeModifiers);

	// https://<ZONE>/cdn-cgi/image/<ACCOUNT-HASH>/<SOURCE-IMAGE>/<OPTIONS>
	const url = operations ? joinURL(baseURL, "cdn-cgi/imagedelivery", accountHash, src, operations) : joinURL(baseURL, "cdn-cgi/imagedelivery", accountHash, src, "w=3840");

	return {
		url,
	};
};

export default defineProvider({
	getImage,
});
