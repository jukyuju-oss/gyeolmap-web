# 결맵 회원 기능 연동

로컬 미리보기에서는 카카오 OAuth와 GA4가 기본으로 꺼져 있습니다. 공용 샘플은 로그인 없이 열립니다. 회원용 학습 세트는 Supabase에 자체 해설을 등록한 경우에만 표시됩니다.

## 발급하거나 결정할 설정

| 항목 | 설정할 곳 |
|---|---|
| 카카오 REST API 키 | Supabase Authentication의 Custom OIDC Client ID |
| 카카오 로그인 Client Secret | Supabase Auth Custom OIDC 설정. 페이지, GitHub 또는 채팅에 붙여 넣지 않음 |
| 카카오 로그인 Redirect URI | Supabase 화면에 표시된 `https://<project-ref>.supabase.co/auth/v1/callback`을 카카오 REST API 키 설정에 등록 |
| Kakao 동의 항목 | 카카오 OIDC 활성화. 이메일, 전화번호, 닉네임, 프로필 사진 등 식별번호 외 항목은 사용 안 함으로 설정 |
| Supabase Project URL 및 publishable key | `assets/site-config.js`에 공개 가능한 키만 설정 |
| Supabase 인증 설정 | 기본 Kakao 제공자는 사용하지 않습니다. Custom OAuth/OIDC에 ID `kakao-id`, 유형 OIDC, Issuer `https://kauth.kakao.com`, Scope `openid`, 이메일 없는 사용자 허용을 설정합니다. 이메일·전화번호 등 다른 가입 제공자를 비활성화합니다. 운영 Site URL과 실제 로컬 주소를 Redirect URLs에 추가 |
| Supabase Vault 재가입 확인용 비밀값 | 32자 이상 무작위 비밀을 `gyeolmap_rejoin_hmac` 이름으로 Vault에서 생성. 운영 중 회전 시 기존 보관 기록에 대한 대응 필요 |
| 무료 회원 관리자 식별자 | 관리자 카카오 가입 후 Supabase Auth 사용자 UUID를 운영자만 DB에서 `gyeolmap_private.admins`에 등록 |
| GA4 웹 데이터 스트림 측정 ID | `G-…`를 `assets/site-config.js`에 입력. 선택적 통계 허용 후에만 로드됨 |
| GA4 추가 설정 | 자동 향상된 측정, Google Signals, 광고 개인화를 사용하지 않는 구성으로 점검. URL·사용자 ID·이벤트에 카카오 번호, 닉네임 또는 질문 내용을 전달하지 않음 |

이 브라우저 구조에는 Supabase secret key, service_role 키 또는 DB 접속 문자열을 넣지 않습니다. GA4의 실제 방문 통계는 GA4에서 보고, 관리자 페이지는 Supabase의 가입·새 세트 열람·다시 보기 집계를 읽습니다. 관리자 화면의 HTML은 정적이지만 데이터 RPC는 DB의 관리자 목록에 있는 인증 사용자만 호출할 수 있습니다.

## 운영 전에 할 일

1. 별도 Supabase 테스트 프로젝트에서 마이그레이션을 적용합니다. 마이그레이션은 Vault와 pgcrypto를 사용하는 Supabase 기준입니다. `gyeolmap_private` 스키마는 Data API Exposed schemas에 추가하지 않습니다. 로그인하지 않은 사용자, 일반 회원, 관리자 권한을 각각 검증합니다.
2. Supabase 지역과 실제 국외 처리 경로를 확인합니다. Supabase는 인증과 회원 기록을 처리하고 GitHub Pages는 정적 웹 호스팅과 접속 보안 로그를 처리합니다. Google Analytics를 켤 경우 그 처리도 함께 확인합니다. 제공자·국가·항목·목적·시점과 방법·보유 기간·거부 방법 및 국내 법상 이전 근거를 확정하고, 필요한 경우 별도의 국외 이전 동의 절차를 준비합니다. 사이트의 약관·개인정보 처리방침은 초안입니다.
3. 승인된 이용약관/정책으로 교체하고 `policyVersion`과 SQL의 동의 버전 값을 동일하게 변경합니다. `memberLoginEnabled`는 이 작업과 실제 Kakao 설정, 권한 테스트가 끝난 뒤에만 켭니다. 가입 동의 체크는 만 14세 이상이라는 자기 확인이며, 신원이나 생년월일을 조회하지 않습니다.
4. 결맵이 작성한 새 자료를 `gyeolmap_private.learning_sets`에 등록합니다. 제목, 자체 해설, 공개일을 넣고 공개 승인 후에만 `published`를 설정합니다. 이미 본 세트는 가입 기록이 있는 본인만, 열람한 다음 주 같은 요일 23:59(한국 시간)까지 다시 열 수 있습니다. 기간은 `gyeolmap_private.review_last_day()`에서 정하며, 만료된 세트는 다시 보기 목록에서 빠지고 열면 `expired`를 반환합니다. 새 세트 수는 한국 시간 기준으로 DB에서 제한합니다. 검색용으로는 첫 문장의 NFC 정규화 후 모든 공백을 뺀 문자열을 UTF-8 SHA-256으로 변환한 소문자 64자리 해시만 `first_line_hash`에 넣습니다. 첫 문장 원문은 저장하거나 검색 요청에 포함하지 않습니다.
5. 탈퇴 요청은 주체를 확인한 뒤 운영자가 SQL Editor에서 `gyeolmap_private.remove_member()`로 처리합니다. 카카오 서비스 연결 해제 및 기존 세션의 처리, 이메일·전화번호·닉네임·프로필 사진이 Auth 원본 기록에 들어오지 않는지 실계정으로 확인합니다. 개인 회원·열람 기록은 삭제되고, 카카오 번호의 키 기반 확인값만 당일 재가입 제한에 사용됩니다. Supabase Cron에서 아래 삭제를 한국 시간 오전 0시 이후 매일 실행하고 동작을 시험합니다. 집계 건수에는 개인 식별 정보가 없습니다.

```sql
delete from gyeolmap_private.rejoin_holds where expires_at <= now();
```
