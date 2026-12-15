import { getSupabase, memberLoginAvailable } from "./supabase.js";

const byId = (id) => document.getElementById(id);
const status = byId("stats-status");
const button = byId("stats-load");
const date = byId("stats-date");
const form = byId("stats-form");
const selectDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
}).formatToParts(new Date());
date.value = ["year", "month", "day"].map((name) => selectDate.find((part) => part.type === name).value).join("-");
let client;

async function loadStats(event) {
  event?.preventDefault();
  button.disabled = true;
  for (const id of ["stat-signups", "stat-new", "stat-reviews"]) byId(id).textContent = "—";
  try {
    const { data, error } = await client.rpc("admin_daily_counts", { target_day: date.value });
    if (error) {
      status.textContent = "관리자 권한이 없거나 통계를 불러오지 못했습니다.";
      return;
    }
    byId("stat-signups").textContent = data.signups;
    byId("stat-new").textContent = data.new_sets;
    byId("stat-reviews").textContent = data.reviews;
    status.textContent = "조회 날짜 " + date.value;
  } catch {
    status.textContent = "통계를 불러오지 못했습니다.";
  } finally {
    button.disabled = false;
  }
}

async function initialise() {
  if (!memberLoginAvailable) return;
  client = await getSupabase();
  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    status.textContent = "결맵 첫 화면에서 관리자 계정으로 카카오 로그인해 주세요.";
    return;
  }
  form.addEventListener("submit", loadStats);
  await loadStats();
}
initialise().catch(() => { status.textContent = "관리자 연결을 확인할 수 없습니다."; });
