# a2matex-be

Backend API cho A2MaTeX: NestJS 11, Prisma 7 (PostgreSQL), Redis, Zod.

## Tài liệu triển khai

| Tài liệu                                                 | Dùng khi                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [docs/deployment-spec.md](docs/deployment-spec.md)       | muốn hiểu kiến trúc, quyết định và những gì đã kiểm chứng                          |
| [docs/deployment-runbook.md](docs/deployment-runbook.md) | cần thao tác thật trên VPS và GitHub: thiết lập lần đầu, deploy, quay lui, sao lưu |

Deploy là tự động: merge vào `staging` sẽ build image, đẩy lên GHCR và cập nhật VPS qua workflow `.github/workflows/deploy.yml`.

## Khóa ký quyền thực thi Product

Xem [hướng dẫn thiết lập execution authorization](docs/execution-authorization-setup.md)
để tạo hoặc dùng lại cặp khóa Ed25519, cấu hình private key cho Backend và đưa public
key tương ứng để bàn giao cho bên triển khai Runtime. Hướng dẫn gồm cấu hình
local/VPS, đường dẫn file PEM và kiểm tra key ID. Tính năng mặc định tắt trong các file env mẫu.

## Tài liệu API

| Tài liệu                                                         | Dùng khi                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [docs/marketplace_public_api.md](docs/marketplace_public_api.md) | ghép nối Frontend với các endpoint Marketplace công khai và đường tải ảnh |

Tài liệu API (Swagger UI) nằm tại `/api/v1/docs` trên mọi môi trường, bản JSON tại `/api/v1/docs-json`.

## Phát triển cục bộ

```bash
npm install
cp .env.example .env            # rồi điền giá trị
npm run compose-up              # postgres + redis + kafka + kafka ui
npm run prisma:generate
npm run prisma:migrate:deploy
npm run seed:roles
npm run seed:permissions
npm run start:dev                # API trên PORT (9999)
npm run start:cron:dev           # job định kỳ trên CRON_PORT (9998), terminal thứ hai
npm run start:consumer:dev       # Kafka handlers, health trên QUEUE_CONSUMER_PORT (9997)
```

Ba tiến trình đọc cùng một `.env` và dùng các cổng khác nhau nên có thể chạy song song.

## Queue consumer

Kafka handler không chạy trong tiến trình API. `src/consumer/main.ts` khởi động một Nest
application context không có HTTP controller; cổng `QUEUE_CONSUMER_PORT` chỉ phục vụ
`GET /health`. Vì vậy một feature module có thể export service dùng chung cho controller
và queue handler mà không mở API route trên cổng consumer.

Handler mới implement `QueueConsumerHandler`, inject service nghiệp vụ bình thường, rồi được
thêm vào danh sách `handlerTypes` trong `src/consumer/consumer.module.ts`. Consumer chỉ khỏe sau
khi mọi subscription đã đăng ký thành công.

## Job định kỳ (cron service)

Job định kỳ không chạy trong tiến trình API. Chúng chạy trong một tiến trình riêng
(`src/cron/main.ts`, prod là container `a2matex-cron`) dùng chung code, Prisma, Redis và
object storage với API, chỉ mở `GET /api/v1/health` trên `CRON_PORT`. Chi tiết:
`specs/005-separate-cron-server/`.

| Biến                          | Mặc định                                               | Ý nghĩa                                         |
| ----------------------------- | ------------------------------------------------------ | ----------------------------------------------- |
| `CRON_PORT`                   | `3001` (`.env.example`: `9998`)                        | cổng health của cron service                    |
| `CRON_SHUTDOWN_GRACE_SECONDS` | `30`                                                   | thời gian chờ job đang chạy dở khi nhận SIGTERM |
| `CRON_TOPUP_RECONCILE`        | trống = `*/<SEPAY_RECONCILE_INTERVAL_MINUTES> * * * *` | lịch job đối soát Sepay; `off` tắt job          |

Lịch chỉ đọc từ biến môi trường lúc khởi động (biểu thức cron 5 trường). Biểu thức sai
làm cron service thoát ngay với thông báo nêu đúng tên biến; API không bị ảnh hưởng.

### Thêm một job mới

1. Tạo `src/cron/jobs/<ten-job>.job.ts`: class `@Injectable()` implement
   `CronJobDefinition` (`src/cron/cron-job.interface.ts`) với `name` duy nhất, `envKey`
   dạng `CRON_<JOB>`, lịch lấy qua `resolveCronSchedule(envConfig.CRON_<JOB>, '<mặc định>')`
   và `run()`. `run()` phải an toàn khi chạy lặp (không có khóa phân tán).
2. Thêm `CRON_<JOB>: z.string().optional().transform(emptyToUndefined)` vào `configSchema`
   trong `src/shared/config.ts`, và một dòng vào `.env.example`, `.env.production.example`.
3. Đăng ký trong `src/cron/cron.module.ts`: thêm class vào `providers` và vào `inject`
   của multi-provider `CRON_JOBS`. Nếu job cần service của một route module, import
   module **không có controller** (ví dụ `TopUpCoreModule`), vì controller của module
   được import sẽ mở route trên cổng cron.

Runner (`CronRunner`) tự lo: kiểm tra biểu thức lúc khởi động, tôn trọng `off`, log
start/finish/thời lượng/kết quả, không chạy chồng cùng một job, bắt lỗi và chờ job
đang dở khi dừng. Job không cần tự làm các việc này. Không cần chạy lại
`seed:permissions` khi thêm job.

## Tools

### Docker

Start the docker container with predefined env

```bash
docker compose --env-file .env -f tools/docker-compose.yaml up -d
```

Start Kafka, create the development topics, and start Kafka UI without starting the other
infrastructure services:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml \
  up -d kafka kafka-init kafka-ui
```

Check Kafka service status and topic initialization:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml \
  ps kafka kafka-init kafka-ui

docker compose --env-file .env -f tools/docker-compose.yaml \
  logs kafka-init
```

List topics:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml exec kafka \
  /opt/kafka/bin/kafka-topics.sh \
  --bootstrap-server kafka:29092 \
  --list
```

After adding a topic to the `kafka-init` loop, provision it without restarting the broker:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml \
  up --force-recreate kafka-init
```

Follow Kafka and Kafka UI logs:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml \
  logs -f kafka kafka-ui
```

Stop the local infrastructure while preserving its volumes:

```bash
docker compose --env-file .env -f tools/docker-compose.yaml down
```

## Prisma

### Migration steps

1. Create migration file with prisma

```bash
npx prisma migrate dev --create-only --config prisma7.config.ts
```

2. Apply migration to the database

```bash
npx prisma migrate deploy --config prisma7.config.ts
```

3. Update schema.prisma from the actual DB

```bash
npx prisma db pull --config prisma7.config.ts
```

4. Generate Prisma Client

```bash
npx prisma generate --config prisma7.config.ts
```

5. Other

Mark a failed migration as rolled-back before retrying

```bash
npx prisma migrate resolve \
  --rolled-back 20261005015649_add_static_storage \
  --config prisma7.config.ts
```

Verify the checksum of modified migration

```bash
sha256sum prisma/migrations/20261005015649_add_static_storage/migration.sql
```

## NestJS

### Start a new module

Generate core files

```bash
npx nest g module routes/<module_name> --no-spec
npx nest g controller routes/<module_name> --no-spec
npx nest g service routes/<module_name> --no-spec
```

Flags meaning

```bash
--dry-run       # show what the command would do
--no-spec       # do not create .spec.ts files
--spec          # force spec files
--flat          # generate without nested folder
--no-flat       # generate folder structure
--skip-import   # do not auto-import into module
--format        # run prettier on generated files
```

## Seed initial data

### Create roles

```bash
npx tsx src/seed/create-role.ts
```

### Create permissions

```bash
npx tsx src/seed/create-permissions.ts
```

### Sync node catalog

```bash
npx tsx src/seed/sync-node-catalog.ts
```
