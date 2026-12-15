import { getSupabase, memberLoginAvailable, policyVersion } from "./supabase.js";
import { configureAnalytics, track } from "./analytics.js";

const byId = (id) => document.getElementById(id);
const consent = byId("member-consent");
const signIn = byId("kakao-sign-in");
const status = byId("member-status");
const pendingConsent = "gyeolmap:pending-consent";
const library = byId("member-library");
const history = byId("member-history-list");
const reading = byId("member-reading");
const searchForm = byId("trial-form");
const searchStatus = byId("exam-search-status");
const searchReading = byId("exam-reading");

document.querySelectorAll("[data-legal-dialog]").forEach((button) => {
  button.addEventListener("click", () => {
    const dialog = byId(button.dataset.legalDialog);
    dialog.showModal();
    dialog.querySelector("h2").focus();
  });
});
configureAnalytics();
byId("hero-sample").addEventListener("click", () => track("sample_open"));

let client;
function syncConsent() {
  signIn.disabled = !client || !consent.checked;
}
consent.addEventListener("change", syncConsent);
signIn.addEventListener("click", async () => {
  if (!client || !consent.checked) return;
  sessionStorage.setItem(pendingConsent, policyVersion);
  const redirectTo = new URL("./", location.href).href;
  const { error } = await client.auth.signInWithOAuth({
    provider: "custom:kakao-id",
    options: { redirectTo, scopes: "openid" }
  });
  if (error) {
    sessionStorage.removeItem(pendingConsent);
    status.textContent = "카카오 로그인을 시작하지 못했습니다. 다시 시도해 주세요.";
  }
});

function showMember(profile) {
  byId("member-sign-in").hidden = Boolean(profile);
  library.hidden = !profile;
  status.textContent = profile ? "" : "동의 항목에 체크한 뒤 카카오로 로그인할 수 있습니다.";
  if (!profile) {
    history.replaceChildren();
    history.hidden = true;
    reading.hidden = true;
    searchReading.hidden = true;
    byId("exam-reading-title").textContent = "";
    byId("exam-reading-text").textContent = "";
    searchStatus.textContent = "";
    byId("member-reading-title").textContent = "";
    byId("member-reading-text").textContent = "";
  }
}

async function openSet(setId) {
  if (!client || library.hidden) return;
  const { data, error } = await client.rpc("open_learning_set", { requested_set: setId });
  if (error) {
    status.textContent = "지문을 열 수 없습니다. 잠시 뒤 다시 시도해 주세요.";
    return;
  }
  if (data.status !== "ok") {
    status.textContent = data.status === "daily_limit"
      ? "오늘 새 지문 한 세트를 이미 열었습니다. 본 지문은 다시 볼 수 있습니다."
      : "열 수 있는 지문이 없습니다.";
    return;
  }
  status.textContent = "";
  byId("member-reading-title").textContent = data.title;
  byId("member-reading-text").textContent = data.study_text;
  reading.hidden = false;
  track(data.is_new ? "member_set_open" : "member_set_review");
}
searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  searchReading.hidden = true;
  searchStatus.textContent = "";
  const normalized = byId("exam-first-line").value.normalize("NFC").replace(/\s+/gu, "");
  if (!normalized) {
    searchStatus.textContent = "기출 지문 첫 문장을 적어 주세요.";
    return;
  }
  if (!memberLoginAvailable) {
    searchStatus.textContent = "기출 해설 검색은 연결 준비 중입니다. 아래 샘플은 바로 볼 수 있습니다.";
    return;
  }
  if (!client || library.hidden) {
    searchStatus.textContent = "카카오 로그인 후 기출 해설을 볼 수 있습니다.";
    return;
  }
  const submit = searchForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const bytes = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const { data, error } = await client.rpc("open_learning_set", { first_line_hash: hash });
    if (error) throw error;
    if (library.hidden) return;
    if (data.status !== "ok") {
      searchStatus.textContent = data.status === "daily_limit"
        ? "오늘 새 지문 한 세트를 이미 열었습니다. 본 지문은 다시 볼 수 있습니다."
        : "해당 지문의 해설을 찾지 못했습니다. 첫 문장을 확인해 주세요.";
      return;
    }
    byId("exam-reading-title").textContent = data.title;
    byId("exam-reading-text").textContent = data.study_text;
    searchReading.hidden = false;
    track(data.is_new ? "member_set_open" : "member_set_review");
  } catch {
    searchStatus.textContent = "해설을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
  } finally {
    submit.disabled = false;
  }
});

byId("member-open-today").addEventListener("click", () => openSet(null));
byId("member-history").addEventListener("click", async () => {
  if (!client || library.hidden) return;
  const { data, error } = await client.rpc("my_learning_history");
  if (error) {
    status.textContent = "열람 기록을 불러오지 못했습니다.";
    return;
  }
  history.replaceChildren();
  for (const set of data) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button sample-button";
    button.textContent = set.title;
    button.addEventListener("click", () => openSet(set.set_id));
    item.append(button);
    history.append(item);
  }
  history.hidden = !data.length;
  status.textContent = data.length ? "" : "다시 볼 지문이 아직 없습니다.";
});
byId("member-sign-out").addEventListener("click", async () => {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) status.textContent = "로그아웃하지 못했습니다. 다시 시도해 주세요.";
  else showMember(null);
});

async function initialise() {
  if (!memberLoginAvailable) return;
  client = await getSupabase();
  syncConsent();
  const { data: { session }, error } = await client.auth.getSession();
  if (error) throw error;
  if (!session) {
    sessionStorage.removeItem(pendingConsent);
    showMember(null);
    return;
  }
  const initial = await client.rpc("my_member_profile");
  if (initial.error) throw initial.error;
  let profile = initial.data;
  if (!profile && sessionStorage.getItem(pendingConsent) === policyVersion) {
    sessionStorage.removeItem(pendingConsent);
    const registration = await client.rpc("register_kakao_member", { agreed_version: policyVersion });
    if (registration.error || registration.data?.status !== "ok") {
      await client.auth.signOut({ scope: "local" });
      showMember(null);
      status.textContent = registration.data?.status === "rejoin_blocked"
        ? "탈퇴 당일에는 다시 가입할 수 없습니다. 다음 날 다시 시도해 주세요."
        : "회원 등록을 완료하지 못했습니다.";
      return;
    }
    profile = registration.data.profile;
  }
  sessionStorage.removeItem(pendingConsent);
  if (!profile) await client.auth.signOut({ scope: "local" });
  showMember(profile);
}
initialise().catch(() => { status.textContent = "회원 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요."; });
