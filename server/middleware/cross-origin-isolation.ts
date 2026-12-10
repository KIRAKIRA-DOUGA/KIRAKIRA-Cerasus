import { defineEventHandler, getCookie, setHeader } from "h3";

type CrossOriginIsolationMode = "off" | "report-only" | "enforce";

export default defineEventHandler(event => {
	const mode = useRuntimeConfig(event).public.crossOriginIsolation as CrossOriginIsolationMode;
	if (mode === "off" || getCookie(event, "language") === "ii") return;
	if (mode === "enforce") {
		setHeader(event, "Cross-Origin-Opener-Policy", "same-origin");
		setHeader(event, "Cross-Origin-Embedder-Policy", "require-corp");
	} else {
		setHeader(event, "Cross-Origin-Opener-Policy-Report-Only", "same-origin");
		setHeader(event, "Cross-Origin-Embedder-Policy-Report-Only", "require-corp");
	}
});
