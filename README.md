# pdf-macro

브라우저에서 Config(JSON)를 만들고, 서버(Express + Puppeteer)가 해당 설정대로 PDF를 생성하는 최소 통합 프로젝트.

## 실행

```bash
npm install
npm start
```

브라우저에서 `http://localhost:3000` 접속 후 `PDF 생성` 버튼을 누르면 `output/` 폴더에 PDF가 생성되고 다운로드 링크가 표시된다.

PDF 생성 중에는 대상 개수, 현재 페이지, 로딩/렌더링 단계, 완료 개수와 진행률 bar가 화면에 표시된다.

PDF 대상 페이지는 `DOMContentLoaded`까지만 기다린 뒤 즉시 DOM을 가져온다. `networkidle`, 추가 대기, 이미지·폰트 로딩 대기는 사용하지 않는다. 페이지 이동, PDF 생성, 로그인, 링크 후보 수집에도 별도 timeout을 두지 않는다. DOM 링크 후보를 가져올 때 사용하는 `접속 후 대기(ms)`는 PDF 생성에는 적용되지 않는다.

## 템플릿 파일

화면에서 저장한 템플릿은 브라우저 `localStorage`가 아니라 `templates/<템플릿 이름>.json` 파일로 저장된다. `templates/`는 `.gitignore` 대상이 아니므로 필요한 템플릿 JSON을 Git에 커밋할 수 있다.

```bash
git add templates/*.json
git commit -m "Add PDF templates"
```

예전 버전의 `localStorage` 템플릿은 첫 접속 때 파일로 자동 이전된다.

## Dynamic 링크와 wildcard

Dynamic pattern은 숫자뿐 아니라 문자열 list와 `*` wildcard를 지원한다. 로그인한 원본 페이지의 특정 DOM에서 링크를 가져오려면 Dynamic 규칙에 DOM selector와 주소 레벨을 입력한 뒤 `DOM 주소 가져오기`를 누른다.

주소 수집은 selector와 일치하는 DOM의 모든 깊이 하위 요소, open Shadow DOM, iframe을 확인한다. 문서와 선택 DOM 내부의 중첩된 스크롤 영역을 아래로 이동하면서 가상 목록에 나타나는 링크도 누적한다. 링크 주소는 `href`, `data-href`, `data-url`, `data-link`, `to`, `option[value]`에서 찾는다. 결과 화면에서 raw 주소 후보와 prefix·레벨·min별 제외 개수를 확인할 수 있다. closed Shadow DOM과 JavaScript `onclick` 내부에만 들어 있는 주소는 가져올 수 없다.

원본 URL 접속 후 기본 2000ms를 추가로 기다린 다음 DOM을 검색한다. Dynamic 규칙의 `접속 후 대기(ms)`에서 0~60000ms로 조정할 수 있으며 값은 템플릿의 `source.waitAfterLoadMs`에 저장된다.

- 주소 레벨은 URL path segment의 0-based index다.
- `-1`은 마지막 path segment다.
- 선택한 segment는 `:n`이 되고 그 값들은 Dynamic list에 들어간다.
- 선택한 segment 이외에 링크마다 달라지는 부분은 `*`가 된다.
- `*`를 포함한 pattern의 실제 URL들은 템플릿의 `targets`에 함께 저장된다.
- URL prefix 필터를 지정하면 해당 prefix로 시작하는 링크만 분석한다. `/course/` 같은 path prefix와 `https://example.com/course/` 같은 절대 URL prefix를 모두 지원한다.
- min 주소값을 지정하면 선택된 `:n`이 숫자로 변환되는 링크에만 최솟값을 적용한다. 예를 들어 min이 `10`이면 `2`는 제외되고 `10`, `20`, `slug`는 유지된다.
- Dynamic list의 모든 값이 숫자로 변환되면 숫자 기준 오름차순으로 정렬한다. 숫자가 아닌 값이 하나라도 섞이면 원래 순서를 유지한다.

같은 origin의 실제 URL은 상대 주소로 저장된다. 링크에 일회용 토큰이나 민감한 query parameter가 들어 있다면 Git에 커밋하기 전에 템플릿의 `targets`를 확인해야 한다.

예를 들어 링크가 `/course/10/intro`, `/course/20/detail`이고 주소 레벨이 `1`이면 pattern은 `/course/:n/*`, list는 `10,20`이 된다.

## 로그인이 필요한 URL

PDF를 만들기 전에 Puppeteer 전용 브라우저 프로필에 한 번 로그인한다.

```bash
npm run login -- "https://example.com/login"
```

열린 브라우저에서 로그인을 완료한 뒤 터미널에서 Enter를 누른다. 이후 `npm start`로 서버를 실행하고 PDF를 생성하면 저장된 로그인 세션을 재사용한다.

프로필은 기본적으로 `.pdf-macro-profile/`에 저장되며 Git에는 포함되지 않는다. 다른 위치를 사용하려면 로그인과 서버 실행 양쪽에 같은 `PDF_MACRO_PROFILE_DIR` 환경 변수를 지정한다.
