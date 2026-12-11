# Phase 0 — Research: Cảnh báo quyền nhạy cảm trên trang chi tiết sản phẩm

**Spec**: [spec.md](./spec.md) · **Ngày**: 2026-12-10

Mọi kết luận dưới đây **đã chạy thật** trên PostgreSQL 17 của container local, không phải suy
luận từ tài liệu. Lệnh và kết quả nguyên văn được chép lại ở từng mục.

---

## R1 — `jsonb_array_elements_text` sẽ làm sập route nếu không chặn trước

**Quyết định**: bọc đối số bằng `CASE WHEN jsonb_typeof(...) = 'array' THEN ... ELSE '[]'::jsonb END`.

**Vì sao không bỏ qua được**: hàm này **ném lỗi** khi đối số không phải mảng, và lỗi trong một
cột `SELECT` làm hỏng cả phản hồi — tức là trang chi tiết của một sản phẩm đang bán bình thường
trả 500 vì một trường phụ.

```
psql> SELECT jsonb_array_elements_text('{"a":1}'::jsonb);
ERROR:  cannot extract elements from an object
```

**Vì sao `CASE` là đủ**: `jsonb_typeof` trả `NULL` chứ không ném lỗi khi đầu vào `NULL`, nên một
phép so sánh duy nhất bắt được cả ba ca hỏng (cột `NULL`, thiếu khoá, giá trị không phải mảng).

```
psql> SELECT jsonb_typeof(NULL::jsonb->'requiredCapabilities');
NULL
```

**Phương án loại bỏ**: lọc `WHERE jsonb_typeof(...) = 'array'` ở mệnh đề ngoài — không dùng được,
vì cột vẫn được tính trước khi lọc áp dụng trong một scalar subquery.

---

## R2 — Mảng rỗng và mảng `NULL` là hai thứ khác nhau, và `jsonb_agg` trả về cái sai

**Quyết định**: bọc toàn bộ `jsonb_agg` bằng `COALESCE(..., '[]'::jsonb)` **ngay trong SQL**.

**Vì sao**: `jsonb_agg` trên không dòng nào trả `NULL`, không phải `[]`.

```
psql> SELECT COALESCE(jsonb_agg(x)::text,'NULL') FROM (SELECT 1 x WHERE false) t;
NULL
```

Không bọc thì ca **phổ biến thứ hai** của tính năng — sản phẩm không cần quyền nào (User Story 2)
— trả `null` vào chỗ Zod đòi một mảng, tức là 500 đúng ở ca đáng ra vô hại nhất.

**Ai sở hữu giá trị mặc định**: SQL, không phải TypeScript. Lý do: cột `media` sẵn có trong cùng
file dùng mẫu ngược lại (`media ?? []` ở tầng TS, xem `toMediaOutput`), nhưng ở đó mảng rỗng và
"không đọc được" đồng nghĩa. Ở đây **chúng không đồng nghĩa** — phân biệt hai ca là toàn bộ mục
đích của FR-006 — nên giá trị mặc định phải nằm cạnh chỗ sinh ra nó.

---

## R3 — Fail-closed khi mã quyền không tra được

**Quyết định**: `LEFT JOIN "Capability"` + `COALESCE(c.name, rc.code)` + `COALESCE(c."isSensitive", true)`,
`description` để nguyên `NULL`.

`INNER JOIN` sẽ **đánh rơi** mã không tra được, đúng hành vi fail-open mà FR-005 cấm.

Kiểm cả 7 ca trong một lượt (dữ liệu giả lập qua `VALUES`, bảng `Capability` là bảng thật):

| ca | `runtimeIr` | `requiredCapabilities` | `requiredCapabilitiesUnknown` |
|---|---|---|---|
| một quyền | `["android.device.control"]` | 1 mục, hydrate đủ | `false` |
| nhiều quyền | 2 mã, thứ tự ngược | 2 mục, **đã sắp theo `code`** | `false` |
| mảng rỗng | `[]` | `[]` | `false` |
| cột `NULL` | `NULL` | `[]` | **`true`** |
| thiếu khoá | `{"entryNodeId":"n1"}` | `[]` | **`true`** |
| không phải mảng | `{"oops":1}` | `[]` | **`true`** |
| mã lạ | `["android.legacy.ghost"]` | 1 mục: `name` = `code`, `description` = `null`, `isSensitive` = `true` | `false` |

| dòng revision không tồn tại | — | `[]` | **`true`** — chỉ khi bọc `COALESCE(..., true)` |

Không ca nào ném lỗi. Câu kiểm nằm ở [`contracts/shape-check.sql`](./contracts/shape-check.sql),
chạy lại được bất cứ lúc nào.

**Ca thứ tám suýt lọt.** Bảy ca đầu kiểm bằng `VALUES` nên dòng revision **luôn tồn tại**. Trong
câu thật, cột được tính bằng subquery tương quan tra `WorkflowRevision` theo khoá chính — và một
subquery vô hướng không tìm thấy dòng nào trả **`NULL`, không phải `false`**:

```
unknown_raw       | (NULL)     ← không bọc COALESCE
unknown_coalesced | t          ← có bọc
```

`NULL` ở đây hỏng theo hai đường: Zod đòi `boolean` nên phản hồi vỡ, hoặc nếu ai đó nới schema
thành nullable thì cờ im lặng thành "không cảnh báo" — đúng fail-open mà FR-006 cấm. **Cả hai cột
mới đều phải có `COALESCE` ngoài cùng**: `'[]'::jsonb` cho mảng, `true` cho cờ.

Khoá ngoại `Submission.workflowRevisionId` khiến ca này gần như không xảy ra. Nhưng fail-closed
không được dựa vào một ràng buộc ở chỗ khác để đúng — nếu nó đúng nhờ khoá ngoại, nó phải đúng cả
khi không có khoá ngoại.

**Cờ không xác định** dùng `jsonb_typeof(...) IS DISTINCT FROM 'array'` chứ không phải `<>`, vì
với `NULL` thì `<>` trả `NULL` còn `IS DISTINCT FROM` trả `true`.

**Sửa lại một khẳng định quá mạnh (đo 2026-12-10).** Ban đầu ghi rằng dùng `<>` là "rơi thẳng vào
fail-open". **Không đúng khi đã có `COALESCE(..., true)` ngoài cùng** — lớp đó biến `NULL` thành
`true`, nên hai cách viết cho kết quả **giống hệt** ở cả bốn ca:

| ca | `IS DISTINCT FROM` | `<>` |
|---|---|---|
| `runtimeIr` NULL | `t` | `t` |
| thiếu khoá | `t` | `t` |
| không phải mảng | `t` | `t` |
| mảng hợp lệ | `f` | `f` |

Vẫn giữ `IS DISTINCT FROM` vì nó **tự đúng một mình**, không phụ thuộc lớp `COALESCE` ở ngoài còn
đó hay không. Nhưng đó là chọn lựa về độ bền, không phải sửa một lỗi fail-open.

---

## R4 — Đặt phép chiếu ở đâu: cột con tương quan, không phải join vào nguồn chung

**Quyết định**: thêm hai cột vào `DETAIL_COLUMNS`, **không** đụng `eligibleProductSource`.

`eligibleProductSource` được dùng chung bởi ba câu: đếm, danh sách, chi tiết. Thêm join ở đó là
bắt trang danh sách trả giá cho một trường nó không dùng — vi phạm FR-007 trực tiếp.

Cột con tương quan tra `WorkflowRevision` theo khoá chính, và file này **đã dùng đúng mẫu đó** cho
`media`. Giữ một kiểu, không phát minh kiểu thứ hai (Nguyên tắc VI).

**Hệ quả về số lượt truy vấn**: `getPublicDetail` hiện chạy **2** lượt (dòng chi tiết + danh sách
offer qua Prisma). Sau thay đổi vẫn là **2** — hai cột mới nằm trong lượt thứ nhất. Đây là lý do
SC-004 được sửa lại từ "một lượt truy vấn" (sai với hiện trạng) thành "không phát sinh thêm lượt
nào".

**Phương án loại bỏ**: thêm một lượt truy vấn thứ ba kiểu như `offers`. Gọn hơn về code nhưng đẩy
chi phí lên mỗi lần xem trang mà không đổi lại được gì.

---

## R5 — Hình dạng contract và tên trường

**Quyết định**: `requiredCapabilities: Capability[]` + `requiredCapabilitiesUnknown: boolean`.

- `requiredCapabilities` là **đúng tên phía frontend đã xin**, giữ nguyên để khỏi phải dịch tên.
- Cờ tách riêng chứ không chèn mục giả vào mảng (chủ repo chốt vòng 2): mảng chỉ chứa quyền thật,
  không trộn dữ liệu bịa.
- Không trả cờ tổng hợp `hasWarning`. Trang chi tiết dù sao cũng phải liệt kê từng quyền, nên cờ
  đó là dữ liệu dẫn xuất — thêm vào chỉ tạo thêm một chỗ để lệch.

Hình dạng đầy đủ kèm 4 ví dụ: [`contracts/marketplace-product-detail.md`](./contracts/marketplace-product-detail.md).

**Bẫy đã ghi vào contract**: mảng rỗng **không** đủ kết luận sản phẩm vô hại — phải xét cờ. Đây là
chỗ phía frontend dễ implement sai nhất.

---

## R6 — Test chạy được ở đâu

**Quyết định**: test schema commit được, **nhưng bắt buộc `vi.mock` `system.constant.ts`**; test
chạm repo/service để local, đặt tên `*.local.spec.ts`.

Lý do kỹ thuật: `config.ts` gọi `process.exit(1)` khi thiếu `.env`, và một spec chạm vào nó sẽ
**giết cả file test** trên CI chứ không phải trượt một case.

**Sửa lại một khẳng định sai.** Ban đầu ghi "schema Zod là import thuần, không chạm config" — kiểm
ra thì **sai**:

```
marketplace-product.model.ts
  → import { DEFAULT_LIMIT } from '../../shared/constants/system.constant.ts'
      → import envConfig from '../config.js'        ← process.exit(1)
```

Chuỗi này tồn tại ngay cả khi test chỉ đụng schema. Nên test schema **vẫn** commit được, nhưng
phải mock `system.constant.ts` — đúng mẫu `vi.mock` mà `admin-analytics.service.spec.ts` đang dùng
cho repo của nó. Không mock là file test chết trên CI.

Phần phải chạy local: câu SQL thật trên dữ liệu thật — mà đó mới là toàn bộ rủi ro của tính năng.

---

## R7 — Dựng dữ liệu nghiệm thu trên môi trường phát triển

**Quyết định**: chèn trực tiếp, và **dựng sản phẩm riêng cho spec 015** thay vì tái dùng 4 sản
phẩm sẵn có.

**Tình trạng DB local (đọc 2026-12-10)**: 4 `Product`, 4 `ProductOffer`, 2 `Capability`,
15 `NodeDefinition` — nhưng **0 `ProductRelease`, 0 `Submission`, 0 `WorkflowRevision`**. Nghĩa là
truy vấn marketplace hiện trả 0 dòng: chạy test bây giờ sẽ "xanh" mà không chứng minh gì.

**Vì sao không tái dùng 4 sản phẩm đó**, dù ban đầu định thế:

- Chúng là fixture của **spec 014** (`Alpha Remover`, `Beta Upscaler`, `Gamma Captioner`,
  `Delta Unsold`) và spec đó đang dở trên cây làm việc. Sửa trạng thái hay gắn release vào chúng
  là đụng vào phần nghiệm thu của người khác.
- Cả 4 offer đều là `ONE_TIME`, **không có `SUBSCRIPTION`** nào. Mà điều kiện lên sàn đòi một
  offer `SUBSCRIPTION` giá > 0 và `durationDays` > 0 — nên dù không vì lý do trên thì vẫn phải
  thêm offer mới.
- 1 trong 4 đang `SUSPENDED`, chỉ còn 3 sản phẩm dùng được, trong khi cần 4 ca.

**Phần dùng lại được**: hai tài khoản nhà phát hành `pub012` / `pub012b` đã thoả **đủ** điều kiện
phía người bán — `PublisherAccount` ACTIVE, `User` ACTIVE, có `Profile` chưa xoá, và có vai trò
`PUBLISHER` ở trạng thái ACTIVE. Đây là bốn điều kiện riêng biệt trong truy vấn, thiếu một cái là
sản phẩm lặng lẽ không ra sàn — nên đã kiểm từng cái thay vì giả định.

**Thứ tự chèn bắt buộc** (suy ra từ khoá ngoại trong `schema.prisma`):

```
Project (đã có) → WorkflowRevision → Submission → ProductRelease → UPDATE Product
```

Ràng buộc dễ vấp, kiểm từ schema:

| Bảng | Ràng buộc | Ghi chú |
|---|---|---|
| `WorkflowRevision` | `@@unique([projectId, sourceDraftVersion])` | mỗi project một số bản nháp khác nhau |
| `WorkflowRevision` | 5 cột JSON `NOT NULL` | `editorGraph`, `inputSchema`, `nodeDefinitionManifest`, `capabilityManifest`, `validationSummary` — `{}` là đủ, chỉ `runtimeIr` mới có nội dung thật |
| `Submission` | `workflowRevisionId` **unique** | 1-1, không tái dùng revision giữa các ca |
| `Submission` | `@@unique([productId, number])` và `@@unique([createdById, idempotencyKey])` | đặt `number` và `idempotencyKey` khác nhau cho từng ca |
| `Submission` | `productSnapshot` phải có `name`/`slug`/`shortDescription`/`description` | phép chiếu đọc text từ đây, không phải từ `Product` |
| `Submission` | `releaseRequest` phải có `minimumLauncherVersion`/`minimumRuntimeVersion` | thiếu thì hai trường này ra `null` và Zod chặn |
| `ProductRelease` | `submissionId` **unique**, `@@unique([productId, version])` | |
| `Product` | phải `status = ACTIVE` **và** có `currentReleaseId` **và** có offer `SUBSCRIPTION` giá > 0, `durationDays` > 0 | thiếu một thứ là sản phẩm không ra sàn, test im lặng trả 0 dòng |

**Bốn ca phủ bởi bốn sản phẩm mới**: một quyền / nhiều quyền / không quyền / `runtimeIr` NULL.
Ca "mã lạ" ghép vào ca một quyền bằng cách thêm một mã không có trong danh mục. Mỗi sản phẩm cần
một `Project` riêng vì `Project`–`Product` là quan hệ 1-1.

**Phương án loại bỏ**: đi qua luồng API thật (tạo publisher → nháp → nộp → duyệt → phát hành).
Giống thật hơn nhưng tốn nhiều công hơn chính phần code, và ca `runtimeIr` NULL vẫn phải sửa tay
vì luồng thật không bao giờ sinh ra nó.

---

## Không còn `NEEDS CLARIFICATION`

Sáu quyết định mở đã được chủ repo chốt trong hai vòng ngày 2026-12-10 (xem mục Clarifications của
spec). Phần kỹ thuật còn lại đã đo xong ở R1–R3; không còn ẩn số nào phải đoán.
