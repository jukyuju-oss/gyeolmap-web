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
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const dialog = byId(button.dataset.legalDialog);
    dialog.showModal();
    dialog.querySelector("h2").focus();
  });
});
configureAnalytics();
byId("hero-trial")?.addEventListener("click", () => track("sample_open"));

// 다시 보기 기간은 DB가 정한다(열람한 다음 주 같은 요일 23:59, 한국 시간). 여기서는 표시만 한다.
const reviewRule = "본 지문은 열람한 다음 주 같은 요일 밤 11시 59분까지 다시 볼 수 있습니다.";
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
function formatLastDay(lastDay) {
  const [year, month, day] = String(lastDay).split("-").map(Number);
  if (!year || !month || !day) return "";
  const weekday = weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${month}월 ${day}일(${weekday}) 밤 11시 59분`;
}
function unavailableMessage(data, fallback) {
  if (data.status === "daily_limit") return `오늘 새 지문 한 세트를 이미 열었습니다. ${reviewRule}`;
  if (data.status === "expired") {
    const until = formatLastDay(data.last_day);
    return `다시 보기 기간${until ? `(${until}까지)` : ""}이 지나 이 지문은 더 열 수 없습니다.`;
  }
  return fallback;
}
function reviewNotice(data) {
  const until = formatLastDay(data.last_day);
  return until ? `${until}까지 다시 볼 수 있습니다.` : "";
}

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
    status.textContent = unavailableMessage(data, "열 수 있는 지문이 없습니다.");
    return;
  }
  status.textContent = reviewNotice(data);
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
    searchStatus.textContent = "기출 해설 서비스 준비 중입니다. 무료 체험하기를 누르면 샘플을 바로 볼 수 있습니다.";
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
      searchStatus.textContent = unavailableMessage(data, "일치하는 기출 지문을 찾지 못했습니다. 첫 문장과 지원 학년도(2020~2027학년도)를 확인해 주세요.");
      return;
    }
    searchStatus.textContent = reviewNotice(data);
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
    const until = formatLastDay(set.last_day);
    button.textContent = until ? `${set.title} · ${until}까지` : set.title;
    button.addEventListener("click", () => openSet(set.set_id));
    item.append(button);
    history.append(item);
  }
  history.hidden = !data.length;
  status.textContent = data.length ? reviewRule : "다시 볼 수 있는 지문이 없습니다. 열람한 지 일주일이 지난 지문은 자동으로 만료됩니다.";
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
