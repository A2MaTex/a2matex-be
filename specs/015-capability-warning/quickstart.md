# Quickstart — Nghiệm thu: Cảnh báo quyền nhạy cảm

**Spec**: [spec.md](./spec.md) · **Contract**: [contracts/marketplace-product-detail.md](./contracts/marketplace-product-detail.md)

Hướng dẫn chạy và kiểm. Không chứa code implement.

## Điều kiện trước

```bash
docker info >/dev/null && npm run compose-up
grep -E '^DATABASE_URL=' .env   # PHẢI trỏ localhost, không phải db.a2matex.com
```

> `.env` có cả `POSTGRES_HOST=db.a2matex.com` (Cloud SQL) lẫn `DATABASE_URL` trỏ local. Prisma chỉ
> đọc `DATABASE_URL`, nhưng bất kỳ script nào tự ghép chuỗi từ `POSTGRES_*` sẽ đi thẳng ra
> production. Tên database hai bên **trùng nhau** (`a2matex_dev`) nên nhìn log không phân biệt
> được — phải nhìn host.

## Bước 1 — Kiểm ngữ nghĩa SQL, trước khi sửa một dòng code nào

Chạy độc lập, không cần dữ liệu sản phẩm. Đây là bước chứng minh phép chiếu đúng ở cả 7 ca
(xem [R1–R3](./research.md)):

```bash
PW=$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2- | tr -d '"')
docker exec -i -e PGPASSWORD="$PW" a2matex-postgres \
  psql -U a2matex_dev -d a2matex_dev -x -f - < specs/015-capability-warning/contracts/shape-check.sql
```

**Đạt khi**: 7 dòng ở câu thứ nhất + 1 dòng ở câu thứ hai, không dòng nào lỗi, khớp bảng ở
[R3](./research.md) — đặc biệt:

- ba ca `nullir` / `nokey` / `notarr` đều cho `requiredCapabilitiesUnknown = t` với mảng `[]`;
- ca `ghost` cho `unknown_raw` **rỗng (NULL)** và `unknown_coalesced = t` — chứng minh `COALESCE`
  ngoài cùng là bắt buộc chứ không phải phòng xa.

**Trượt nếu** thấy `ERROR: cannot extract elements from an object` → mất lớp chặn `jsonb_typeof`.

## Bước 2 — Dựng dữ liệu bốn ca

Môi trường local hiện **không có bản phát hành nào** (0 `ProductRelease` / 0 `Submission` /
0 `WorkflowRevision`), nên không dựng thì mọi test đều xanh mà vô nghĩa.

Dựng **sản phẩm riêng cho spec này**, không đụng 4 sản phẩm của spec 014. Dùng lại tài khoản nhà
phát hành `pub012` đã thoả đủ điều kiện phía người bán.

Thứ tự bắt buộc, cho mỗi ca:

```
Project → WorkflowRevision → Submission → ProductRelease → UPDATE Product.currentReleaseId
                                                        └→ ProductOffer (SUBSCRIPTION)
```

| Ca | `runtimeIr` | Kỳ vọng |
|---|---|---|
| A — một quyền + một mã lạ | `["android.device.control","android.legacy.ghost"]` | 2 mục, cờ `false`, mục lạ có `name = code`, `description: null`, `isSensitive: true` |
| B — nhiều quyền | `["android.screen.capture","android.device.control"]` | 2 mục, **sắp lại theo `code`**, cờ `false` |
| C — không quyền | `{"requiredCapabilities":[]}` | `[]`, cờ `false` |
| D — không đọc được | `runtimeIr` để `NULL` | `[]`, cờ **`true`** |

Ràng buộc dễ vấp khi chèn (đầy đủ ở [R7](./research.md)):

- `Project`–`Product` là **1-1** → mỗi ca một project riêng.
- `Submission.productSnapshot` phải có `name`, `slug`, `shortDescription`, `description`; text của
  phản hồi đọc từ đây **chứ không phải** từ bảng `Product`.
- `Submission.releaseRequest` phải có `minimumLauncherVersion` và `minimumRuntimeVersion`, thiếu
  thì Zod chặn cả phản hồi.
- `Product` phải `ACTIVE`, có `currentReleaseId`, **và** có offer `SUBSCRIPTION` giá > 0 với
  `durationDays` > 0. Thiếu bất kỳ cái nào thì sản phẩm không ra sàn và bước 4 trả 404 — dễ nhầm
  thành lỗi code.

Đặt script ở `specs/015-capability-warning/fixtures.local.sql` (đuôi `.local.sql` đã nằm trong
`.gitignore`, không lên repo).

## Bước 3 — Chạy trên bản `dist`, không phải `start:dev`

```bash
npm run build && node dist/main.js
```

> Cổng là `PORT` trong `.env` — hiện là **9999**, không phải 3000.

> `start:dev` chạy qua tsx, **không emit decorator metadata**, nên DTO không được validate. Một
> phản hồi sai hình dạng vẫn lọt ở chế độ dev rồi hỏng trên production. Nghiệm thu phải trên `dist`.

## Bước 4 — Kiểm bốn ca qua HTTP

```bash
for id in <A> <B> <C> <D>; do
  curl -s "http://localhost:9999/api/v1/marketplace/products/$id" \
    | python3 -c 'import sys,json; d=json.load(sys.stdin)["data"]; print(d["name"], "|", d["requiredCapabilitiesUnknown"], "|", [c["code"] for c in d["requiredCapabilities"]])'
done
```

**Đạt khi** bốn dòng khớp bảng ở Bước 2, và với ca A, mục `android.legacy.ghost` có
`isSensitive: true` (fail-closed) chứ không bị loại khỏi danh sách.

## Bước 5 — Chứng minh trang danh sách không đổi (FR-007)

```bash
curl -s 'http://localhost:9999/api/v1/marketplace/products?limit=50' \
  | python3 -c 'import sys,json; it=json.load(sys.stdin)["data"]["items"]; print("items:",len(it)); print("rò rỉ:", [k for k in it[0] if "apabilit" in k] if it else "n/a")'
```

**Đạt khi** `rò rỉ: []` — không trường nào liên quan quyền lọt sang danh sách.

## Bước 6 — Test tự động

```bash
npm run lint && npm test
```

- **Commit được**: test schema Zod của hai trường mới (import thuần, không chạm config).
- **Chỉ chạy local**, đặt tên `*.local.spec.ts`: bất kỳ test nào import repo hoặc service.
  `config.ts` gọi `process.exit(1)` khi thiếu `.env`, mà repo import `getPagination` →
  `system.constant` → `config`, nên một test như vậy **giết cả file** trên CI chứ không chỉ trượt
  một case. Xem [R6](./research.md).

## Bảng nghiệm thu

| # | Kiểm | Yêu cầu | Đạt khi |
|---|---|---|---|
| 1 | Ngữ nghĩa SQL, 8 ca | R1–R3 | 7 + 1 dòng, 0 lỗi |
| 1b | Dòng revision không tồn tại | R3 | `unknown_coalesced = t`, không phải NULL |
| 2 | Ca A — quyền + mã lạ | FR-001, FR-005 | mã lạ còn trong danh sách, `isSensitive: true` |
| 3 | Ca B — nhiều quyền | FR-004 | thứ tự theo `code`, ổn định qua nhiều lần gọi |
| 4 | Ca C — không quyền | US2 | `[]` + cờ `false`, không 500 |
| 5 | Ca D — không đọc được | FR-006, FR-006a | `[]` + cờ **`true`** |
| 6 | Danh sách không đổi | FR-007 | không trường mới nào xuất hiện |
| 7 | Không migration | FR-011 | `prisma migrate diff` báo không khác biệt |
| 8 | Lint + test | Nguyên tắc IV | cả hai xanh |

Hai ca **C** và **D** phải được kiểm **cùng nhau**. Chúng trả cùng một mảng rỗng và chỉ khác nhau
ở cờ; kiểm riêng từng ca thì một lỗi gộp hai trạng thái vẫn lọt qua.
