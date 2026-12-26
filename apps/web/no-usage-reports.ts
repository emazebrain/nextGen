import type { Plugin } from "vite";

const FIND = "flush(t,e){if(this.error)";
/**
 * MediaPipe sends usage figures (timings, not pictures) to Google once a minute. This cuts that out: the list is
 * emptied before anything is sent. The build stops if the code is not where it was, so an update of the library can't
 * bring the reports back unnoticed (ADR 0048).
 */
export function noUsageReports(): Plugin {
  return {
    name: "emb-no-usage-reports",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("@mediapipe") || !/vision_bundle\.(mjs|js)/.test(id)) return null;
      if (code.split(FIND).length !== 2) throw new Error("MediaPipe's usage reports are not where they were: read the new version before using it.");
      return { code: code.replace(FIND, "flush(t,e){this.i=[];if(this.error)"), map: null };
    },
  };
}
