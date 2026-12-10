import English from "../i18n/locales/English";
import type { VideoReviewReasonDto } from "./api/Video/VideoControllerDto";

const reasonCodes: ReadonlyMap<string, keyof typeof English.video_review.reason> = new Map([
	["copyright", "copyright"],
	["metadata", "metadata"],
	["video_content", "video_content"],
]);

/**
 * 本地化稿件审核理由，并在模板不可识别时显示审核当时保存的理由快照。
 * @returns 理由的格式化函数。
 */
export function useVideoReviewReason() {
	const { locale, t } = useI18n();

	return (reason?: VideoReviewReasonDto) => {
		if (!reason) return [];
		const languageTag = getCurrentLocaleLangCode(locale.value, true);
		const language = languageTag.split("-")[0];
		const lines = (reason.reasonCodes ?? []).flatMap(code => {
			const snapshot = reason.reasonSnapshot?.[code];
			const key = reasonCodes.get(code);
			const localText = snapshot?.[locale.value] ?? snapshot?.[languageTag] ?? snapshot?.[language];
			const englishText = snapshot?.en ?? snapshot?.["en-US"];
			const knownText = key && (!snapshot || englishText === English.video_review.reason[key]) ?
				t(`video_review.reason.${key}`) :
				undefined;
			const label = localText ?? knownText ?? englishText ?? Object.values(snapshot ?? {})[0];
			return label ? [label] : [];
		});
		if (reason.reasonDetail?.trim()) lines.push(reason.reasonDetail);
		return lines;
	};
}
