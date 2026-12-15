import { config } from "./site-config.js";

const id = config.ga4MeasurementId;
const events = new Set(["sample_open", "member_set_open", "member_set_review"]);
const consentKey = "gyeolmap:analytics";
let enabled = false;
let loaded = false;

export function track(name) {
  if (enabled && loaded && events.has(name)) window.gtag("event", name);
}

export function configureAnalytics() {
  if (!/^G-[A-Z0-9]+$/.test(id)) return;
  const controls = document.getElementById("analytics-controls");
  const status = document.getElementById("analytics-status");
  controls.hidden = false;
  const setEnabled = (allowed) => {
    enabled = allowed;
    window["ga-disable-" + id] = !allowed;
    status.textContent = allowed ? "방문 통계를 허용했습니다." : "방문 통계를 사용하지 않습니다.";
    if (!allowed || loaded) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", id, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      send_page_view: false,
      page_location: location.origin + location.pathname,
      page_referrer: ""
    });
    window.gtag("event", "page_view");
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
    document.head.append(script);
    loaded = true;
  };
  for (const [buttonId, allowed] of [["analytics-allow", true], ["analytics-deny", false]]) {
    document.getElementById(buttonId).addEventListener("click", () => {
      localStorage.setItem(consentKey, allowed ? "yes" : "no");
      setEnabled(allowed);
    });
  }
  setEnabled(localStorage.getItem(consentKey) === "yes");
}
