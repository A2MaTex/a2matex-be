# Hướng dẫn đưa a2matex-be lên VPS

Thiết kế và lý do nằm ở [`specs/001-vps-deployment/spec.md`](../specs/001-vps-deployment/spec.md) (pipeline, VM, HTTPS) và
[`specs/004-cloud-sql-postgres/spec.md`](../specs/004-cloud-sql-postgres/spec.md) (Postgres trên Cloud SQL, truy cập cho dev).
Tài liệu này chỉ là các bước thao tác.

Có hai phần. Phần A làm một lần khi thiết lập, bắt đầu từ A0 nếu bạn tạo máy trên Google Cloud, hoặc từ A1 nếu đã có VPS. Sau đó mọi lần deploy đều tự động ở phần B.

## A. Thiết lập lần đầu

Thứ tự quan trọng: chuẩn bị VPS và secrets trước, push code sau, để lần chạy workflow đầu tiên deploy được luôn.

### A0. Tạo máy trên Google Cloud bằng gcloud

Bỏ qua mục này nếu bạn đã có VPS ở nơi khác. Google Cloud khác VPS thường ở ba chỗ: tường lửa nằm ở lớp mạng VPC chứ không chỉ trong máy, IP mặc định là IP tạm có thể đổi khi tắt bật, và user SSH được tạo qua metadata của máy chứ không phải `ssh-copy-id`. Các lệnh dưới đây xử lý cả ba.

Cần có sẵn `gcloud` CLI và một dự án đã bật billing. Đặt biến dùng lại cho cả mục:

```bash
export PROJECT_ID=a2matex-prod
export REGION=asia-southeast1
export ZONE=asia-southeast1-b
export VM=a2matex-vps
export IP_NAME=a2matex-ip

gcloud auth login
gcloud config set project "$PROJECT_ID"
gcloud config set compute/zone "$ZONE"
gcloud services enable compute.googleapis.com
```

Singapore là vùng gần Việt Nam nhất. Đổi `REGION` và `ZONE` nếu bạn muốn nơi khác, hai giá trị phải cùng vùng.

**Hiện trạng 2026-10-20:** production được dựng lại từ đầu trong project mới `a2matex-prod`
(tài khoản Google mới, tài khoản cũ hết credit). Máy là `a2matex-vps`, IP tĩnh `a2matex-ip` =
`34.87.159.150`, e2-small. Máy cũ `34.87.57.207` nằm trong project
`robust-habitat-505713-b6` của tài khoản cũ, xem mục B "Gỡ VM cũ". Nếu dựng thêm một máy trong
cùng project thì đặt tên khác cho máy và IP, và bỏ qua lỗi "already exists" của firewall rule.

**Đặt IP tĩnh trước**, để tên miền không bị trỏ sai khi máy khởi động lại:

```bash
gcloud compute addresses create "$IP_NAME" --region="$REGION"
gcloud compute addresses describe "$IP_NAME" --region="$REGION" --format='value(address)'
```

Ghi lại IP in ra. Đây là giá trị cho bản ghi A ở bước A2 và cho secret `VPS_HOST` ở bước A4.

**Mở cổng web ở tường lửa VPC.** Lệnh `ufw` ở A1 chỉ mở trong máy, không đủ:

```bash
gcloud compute firewall-rules create a2matex-allow-web \
  --network=default --direction=INGRESS --action=ALLOW \
  --rules=tcp:80,tcp:443,udp:443 --source-ranges=0.0.0.0/0 \
  --target-tags=a2matex-web
```

Mạng `default` đã có sẵn rule cho SSH cổng 22. Nếu bạn dùng VPC tự tạo thì thêm một rule tương tự cho `tcp:22`.

**Tạo máy.** e2-small có 2 vCPU chia sẻ và 2 GB RAM, đủ cho API, Redis và Caddy vì Postgres nằm trên Cloud SQL (A5) và không build gì trên máy. Chọn e2-medium 4 GB nếu muốn dư tài nguyên. Đĩa 20 GB là đủ vì dữ liệu Postgres không còn nằm trên máy; `--metadata=enable-oslogin=FALSE` để khoá SSH đưa qua metadata ở bước dưới có hiệu lực ngay.

```bash
gcloud compute instances create "$VM" \
  --machine-type=e2-small \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB --boot-disk-type=pd-balanced \
  --address="$IP_NAME" \
  --tags=a2matex-web \
  --metadata=enable-oslogin=FALSE
```

**Tạo user `deploy` cho CI và cho chính bạn.** Tạo khóa trên máy bạn rồi đưa khóa công khai vào metadata của máy. Guest agent của Google sẽ tự tạo user Linux tên `deploy` có quyền sudo. Đã có `~/.ssh/a2matex-deploy` từ máy cũ thì bỏ dòng `ssh-keygen`, dùng lại khoá đó; secret `VPS_SSH_KEY` trên GitHub nhờ vậy không đổi:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/a2matex-deploy -N "" -C "github-actions-a2matex"
echo "deploy:$(cat ~/.ssh/a2matex-deploy.pub)" > /tmp/a2matex-ssh-keys
gcloud compute instances add-metadata "$VM" --metadata-from-file ssh-keys=/tmp/a2matex-ssh-keys
rm /tmp/a2matex-ssh-keys
```

Đợi khoảng 30 giây rồi kiểm tra:

```bash
ssh -i ~/.ssh/a2matex-deploy deploy@<IP tĩnh> 'whoami && sudo -n true && echo sudo OK'
```

Từ đây trở đi, **mọi lệnh trên VPS chạy bằng user `deploy` qua khóa này**, kể cả bước A1. Nhờ vậy `deploy` sở hữu `/opt/a2matex` và thuộc group `docker`, đúng những gì CI cần. Nếu bạn vào máy bằng `gcloud compute ssh` thì Google tạo một user khác theo tài khoản của bạn, và các bước phân quyền ở A1 sẽ gán nhầm cho user đó.

Nếu `ssh deploy@...` báo Permission denied dù đã đợi, nhiều khả năng dự án đang bật OS Login khiến metadata bị bỏ qua. Tắt riêng cho máy này:

```bash
gcloud compute instances add-metadata "$VM" --metadata enable-oslogin=FALSE
```

Chi phí tham khảo tại Singapore: e2-small khoảng 15 USD một tháng, e2-medium khoảng 30 USD, cộng khoảng 2 USD cho ổ đĩa 20 GB, chưa kể lưu lượng ra ngoài. Cloud SQL `db-g1-small` ở A5 khoảng 30 USD.

### A1. Cài Docker và tường lửa trên VPS

VPS Ubuntu 22.04 hoặc 24.04, 1 GB RAM là đủ vì không build trên đó.

Nếu đã làm A0 trên Google Cloud, đăng nhập bằng `ssh -i ~/.ssh/a2matex-deploy deploy@<IP tĩnh>` rồi chạy tiếp. Biến `$USER` khi đó là `deploy`.

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker
docker compose version

sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable

sudo mkdir -p /opt/a2matex/deploy
sudo chown -R "$USER" /opt/a2matex
```

Máy e2-small chỉ có 2 GB RAM và không có swap mặc định. Thêm 1 GB swap làm đệm khi kéo image
hay khi Node tạm vượt mức, để tránh OOM killer giết container:

```bash
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

Không `ufw allow` 5432 hay 6379. Postgres không chạy trên VPS: nó nằm trên Cloud SQL và app nối
tới IP nội bộ trong VPC (A5), không qua internet. Redis chỉ nằm trong mạng Docker và loopback của
VPS, vào từ máy cá nhân bằng SSH tunnel (A10). Lưu ý `ufw` không chặn được cổng do Docker publish,
nên không dựa vào nó cho hai cổng này; tường lửa VPC mới là chốt chặn.

### A2. Trỏ tên miền

Tạo bản ghi A cho tên miền API về IP của VPS. Caddy cần tên miền phân giải được và cổng 80 mở để xin chứng chỉ.

Production dùng `api.a2matex.com`; từ 2026-10-20 bản ghi A phải trỏ về IP máy mới `34.87.159.150`
(trước đó là `34.87.57.207`, máy cũ). Tên miền `a2matex.com` đăng ký tại Nhân Hòa, DNS quản tại `zonedns.vn` với
nameserver `ns1-4.zonedns.vn`; trang đó đăng nhập bằng **chính tên miền** làm tên tài khoản,
không phải email.

```bash
dig +short api.a2matex.com
```

**Đang thay VM cũ bằng VM mới?** Caddy trên máy mới chỉ xin được chứng chỉ khi tên miền đã trỏ về
IP mới, nên trỏ DNS ngay sau khi xong A0 và A1, trước lần deploy đầu tiên. Từ lúc đó máy cũ ngừng
phục vụ tên miền; chấp nhận vì đây là dựng lại từ đầu, không chuyển dữ liệu. Sửa bản ghi A
`api.a2matex.com` sang IP tĩnh mới tại zonedns.vn, kiểm tra cả bốn nameserver bằng lệnh ở mục
"Đổi sang tên miền khác" bên dưới, rồi mới làm A5 trở đi.

**Chưa có tên miền?** Dùng `sslip.io`, dịch vụ DNS công cộng miễn phí: tên `<IP với dấu gạch>.sslip.io` tự phân giải về IP đó, ví dụ `34-87-57-207.sslip.io` về `34.87.57.207`. Let's Encrypt cấp chứng chỉ thật cho tên này nên có HTTPS ngay. Điền tên đó vào `APP_DOMAIN`, sau này có tên miền riêng thì làm theo mục ngay dưới.

#### Đổi sang tên miền khác về sau

`deploy/Caddyfile` chỉ có **một** site block khoá theo `APP_DOMAIN`. Đổi biến đó sang tên chưa
phân giải được thì Caddy vừa ngừng phục vụ tên cũ vừa xin chứng chỉ thất bại, và Let's Encrypt
giới hạn số lần hỏng mỗi giờ. Luôn làm đúng thứ tự:

1. Tạo bản ghi A cho tên mới về IP của VPS, TTL thấp (300) cho lần đầu.
2. Xác nhận **mọi** nameserver của zone đã trả đúng IP trước khi đụng VPS. Nhân Hòa đồng bộ
   lệch nhau vài chục giây giữa `ns1` và `ns4`:
   ```bash
   for ns in ns1 ns2 ns3 ns4; do dig +short A api.<tên mới> @$ns.zonedns.vn; done
   ```
3. Trên VPS, đổi một dòng rồi khởi động lại Caddy. Lưu ý: `app` cũng đọc chính
   `.env.production` qua `env_file`, nên Compose phát hiện file đổi và **tạo lại cả `app`**
   dù bạn chỉ gọi tên `caddy`. Đã kiểm ngày 2026-10-08: `a2matex-app` và `a2matex-caddy`
   cùng khởi động lại, chấp nhận một nhịp gián đoạn ngắn vài giây. `postgres` và `redis`
   không bị đụng:
   ```bash
   cd /opt/a2matex
   cp .env.production .env.production.bak
   sed -i 's/^APP_DOMAIN=.*/APP_DOMAIN=api.<tên mới>/' .env.production
   a2c up -d caddy && a2c logs -f caddy
   ```
   Volume `caddy-data` giữ nguyên nên chứng chỉ cũ không mất.
4. Kiểm từ ngoài. `curl` trên máy không phân giải được tên mới thì chỉ định IP thủ công, đừng
   vội kết luận là sập:
   ```bash
   curl -sI --resolve api.<tên mới>:443:<IP> https://api.<tên mới>/api/v1/docs
   echo | openssl s_client -connect <IP>:443 -servername api.<tên mới> 2>/dev/null \
     | openssl x509 -noout -subject -issuer -dates
   ```

Sau khi đổi, tên cũ ngừng phục vụ hoàn toàn. Muốn giữ song song hai tên thì phải sửa
`deploy/Caddyfile` cho site block nhận cả hai hostname, tức là một commit, một lần deploy, **và**
`a2c up -d --force-recreate caddy` sau deploy: Caddyfile là bind mount một file, rsync của CI ghi
file mới (inode mới) nên container vẫn thấy bản cũ cho tới khi được tạo lại, kể cả khi gọi
`caddy reload`.

### A3. Tạo khóa SSH riêng cho CI

Nếu đã làm A0 trên Google Cloud thì khóa đã tạo và đã đưa lên máy, chỉ cần chạy lệnh kiểm tra ở cuối mục này.

Chạy trên máy bạn, không dùng lại khóa cá nhân:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/a2matex-deploy -N "" -C "github-actions-a2matex"
```

Đưa khóa công khai lên VPS:

```bash
ssh-copy-id -i ~/.ssh/a2matex-deploy.pub user@ip-vps
```

Kiểm tra đăng nhập được bằng khóa đó:

```bash
ssh -i ~/.ssh/a2matex-deploy user@ip-vps 'docker ps'
```

### A4. Khai báo secrets trên GitHub

Vào repo, Settings, Secrets and variables, Actions, New repository secret.

| Tên | Giá trị |
| --- | --- |
| `VPS_HOST` | IP hoặc hostname của VPS |
| `VPS_USER` | user đã tạo ở A1 |
| `VPS_SSH_KEY` | toàn bộ nội dung file `~/.ssh/a2matex-deploy`, kể cả dòng đầu và dòng cuối |
| `VPS_PORT` | chỉ khai báo nếu SSH không dùng cổng 22 |

Với máy tạo theo A0: `VPS_HOST` là IP tĩnh, `VPS_USER` là `deploy`.

Lấy nội dung khóa riêng bằng:

```bash
cat ~/.ssh/a2matex-deploy
```

### A5. Tạo Postgres trên Cloud SQL

Thiết kế và lý do ở [`specs/004-cloud-sql-postgres/spec.md`](../specs/004-cloud-sql-postgres/spec.md).
Tóm tắt: một instance Cloud SQL for PostgreSQL 17 trong cùng project và cùng VPC `default` với
VM; app nối qua **Private IP**, bắt buộc SSL; dev nối qua Cloud SQL Auth Proxy bằng tài khoản
Google (A10). Postgres không còn trong compose. Mọi lệnh `gcloud` ở đây chạy trong Cloud Shell
trên console nếu máy bạn không cài `gcloud`.

#### A5.1 Bật API

```bash
gcloud config set project a2matex-prod
gcloud services enable sqladmin.googleapis.com servicenetworking.googleapis.com
```

#### A5.2 Private Service Access, làm một lần cho project

Cầu nối để Cloud SQL có một IP `10.x` trong VPC `default`, nơi VM đang đứng. Console: VPC
network, mạng `default`, tab Private services access, Allocate IP range rồi Create connection.
Bằng lệnh:

```bash
gcloud compute addresses create google-managed-services-default \
  --global --purpose=VPC_PEERING --prefix-length=20 --network=default
gcloud services vpc-peerings connect \
  --service=servicenetworking.googleapis.com \
  --ranges=google-managed-services-default --network=default
```

Không cần firewall rule: VM đi ra range này theo luật egress mặc định, còn phía Cloud SQL tự
kiểm soát ai được vào. Đã có từ trước thì hai lệnh báo "already exists", bỏ qua.

#### A5.3 Tạo instance

Console: SQL, Create instance, PostgreSQL, edition **Enterprise** (không phải Enterprise Plus).

| Mục | Giá trị |
| --- | --- |
| Instance ID | `a2matex-pg` |
| Mật khẩu user `postgres` | `openssl rand -base64 24`, lưu vào trình quản lý mật khẩu |
| Database version | PostgreSQL 17 |
| Region, zone | `asia-southeast1`, Single zone, `asia-southeast1-b` |
| Machine | Shared core, 1 vCPU, 1.7 GB (`db-g1-small`) |
| Storage | SSD, 10 GB, bật Enable automatic storage increases |
| Connections | tick **Private IP** mạng `default`; tick **Public IP**; **không** thêm Authorized network |
| Security, SSL mode | Allow only SSL connections |
| Data protection | Automated backups bật; Point-in-time recovery bật; Deletion protection bật |
| Maintenance | Sunday, 03:00 giờ Việt Nam |

Bằng lệnh (giờ ghi theo UTC, `20:00` là 03:00 sáng Việt Nam), tạo mất 5 tới 10 phút:

```bash
gcloud sql instances create a2matex-pg \
  --database-version=POSTGRES_17 --edition=ENTERPRISE --tier=db-g1-small \
  --region=asia-southeast1 --zone=asia-southeast1-b --availability-type=ZONAL \
  --storage-type=SSD --storage-size=10GB --storage-auto-increase \
  --network=projects/a2matex-prod/global/networks/default --assign-ip \
  --ssl-mode=ENCRYPTED_ONLY \
  --backup-start-time=20:00 --enable-point-in-time-recovery \
  --retained-backups-count=7 --retained-transaction-log-days=7 \
  --maintenance-window-day=SUN --maintenance-window-hour=20 \
  --deletion-protection \
  --root-password='<mật khẩu postgres>'
```

Public IP chỉ để Auth Proxy của dev nối tới (A10); không có authorized network nên kết nối
thẳng từ internet bị từ chối. Ghi lại hai giá trị dùng ở các bước sau:

```bash
gcloud sql instances describe a2matex-pg --format='table(ipAddresses[].type,ipAddresses[].ipAddress)'
gcloud sql instances describe a2matex-pg --format='value(connectionName)'
```

Dòng `PRIVATE` là IP cho `DATABASE_URL` ở A6. `connectionName` có dạng
`a2matex-prod:asia-southeast1:a2matex-pg`, dùng cho Auth Proxy.

#### A5.4 Database và role của app

Tạo database bằng console (tab Databases, Create database, tên `a2matex`) hoặc:

```bash
gcloud sql databases create a2matex --instance=a2matex-pg
```

**Không** tạo user `a2matex` ở tab Users của console: user tạo ở đó được cấp `cloudsqlsuperuser`.
Thay vào đó mở **Cloud SQL Studio** trong trang instance, đăng nhập database `postgres`, user
`postgres`, và chạy:

```sql
CREATE ROLE a2matex LOGIN PASSWORD '<mật khẩu app, sinh bằng openssl rand -base64 24>';
GRANT a2matex TO postgres;
ALTER DATABASE a2matex OWNER TO a2matex;
```

Role app là chủ database nhưng không phải superuser. Migration của Prisma chạy bằng role này
nên mọi bảng sẽ thuộc nó. Mật khẩu này điền vào `POSTGRES_PASSWORD` và `DATABASE_URL` ở A6.

#### A5.5 Role nhóm cho dev

Vẫn trong Cloud SQL Studio, đổi sang database `a2matex` (user `postgres`), dán toàn bộ
`deploy/postgres/roles.sql` và chạy. File tạo `db_readonly` và `db_readwrite` (không LOGIN) kèm
quyền cho bảng hiện có và bảng do migration tạo về sau. Chạy lại không lỗi. Tài khoản từng dev
tạo ở A10.1.

#### A5.6 Kiểm tra từ VPS

Chạy trên VPS sau A1, dùng image Postgres chỉ để có `psql`. Kỳ vọng lần lượt: trả về `1`, bị từ
chối vì không SSL, hết giờ vì Public IP không có authorized network.

```bash
PG=postgres:17-alpine
docker run --rm -e PGPASSWORD='<mật khẩu app>' $PG \
  psql "postgresql://a2matex@<PRIVATE_IP>:5432/a2matex?sslmode=require" -c 'select 1'
docker run --rm -e PGPASSWORD='<mật khẩu app>' $PG \
  psql "postgresql://a2matex@<PRIVATE_IP>:5432/a2matex?sslmode=disable" -c 'select 1'
docker run --rm -e PGPASSWORD='<mật khẩu app>' $PG \
  psql "postgresql://a2matex@<PUBLIC_IP>:5432/a2matex?sslmode=require" -c 'select 1'
```

Lệnh đầu hết giờ thì xem lại A5.2 (Private Service Access) và IP ở A5.3.

### A6. Tạo file biến môi trường trên VPS

```bash
ssh user@ip-vps
cd /opt/a2matex
```

Chép nội dung file `.env.production.example` trong repo vào `/opt/a2matex/.env.production` rồi điền giá trị. Cách nhanh nhất là chép từ máy bạn:

```bash
scp .env.production.example user@ip-vps:/opt/a2matex/.env.production
ssh user@ip-vps 'chmod 600 /opt/a2matex/.env.production && nano /opt/a2matex/.env.production'
```

Sinh hai khóa JWT, mỗi khóa một chuỗi riêng:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Các giá trị bắt buộc phải sửa:

| Biến | Điền gì |
| --- | --- |
| `IMAGE_REPO` | `ghcr.io/<tên org viết thường>/a2matex-be`. Với org `A2MaTex` là `ghcr.io/a2matex/a2matex-be` |
| `APP_DOMAIN` | tên miền ở A2. Production hiện là `api.a2matex.com` |
| `ACME_EMAIL` | email của bạn |
| `CORS_ORIGIN` | domain frontend, ví dụ `https://app.a2matex.com`. Chưa có frontend thì để `*`: API vẫn gọi được từ Swagger, curl, Postman, nhưng trình duyệt sẽ không gửi cookie đăng nhập cho tới khi đặt domain cụ thể. Đổi sau bằng `sed -i` vào file rồi `a2c up -d app` |
| `POSTGRES_HOST` | Private IP của instance Cloud SQL, lấy ở A5.3 |
| `POSTGRES_PASSWORD` | mật khẩu role app tạo ở A5.4, và sửa cùng chuỗi đó bên trong `DATABASE_URL` |
| `DATABASE_URL` | `postgresql://a2matex:<mật khẩu>@<PRIVATE_IP>:5432/a2matex?schema=public&sslmode=require&uselibpqcompat=true`, giữ nguyên hai tham số cuối |
| `REDIS_PASSWORD` | mật khẩu mạnh |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` | hai chuỗi vừa sinh |
| `RESEND_API_KEY` | khóa từ Resend |
| `EMAIL_FROM` | địa chỉ thuộc domain đã xác thực trên Resend |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | tài khoản quản trị đầu tiên |

Script deploy sẽ từ chối chạy nếu file còn chuỗi `CHANGE_ME`.

Hai tham số cuối của `DATABASE_URL` bắt buộc và có lý do riêng. `sslmode=require` vì Cloud SQL chỉ
nhận kết nối SSL. `uselibpqcompat=true` vì driver `pg` mà app dùng mặc định xác minh chứng chỉ máy
chủ theo CA hệ thống, trong khi Cloud SQL ký bằng CA riêng của Google; thiếu nó app báo
`self-signed certificate in certificate chain`. Prisma CLI (job `migrate`) bỏ qua tham số lạ nên
cùng một URL dùng được cho cả hai.

### A7. Commit và push

Trên máy bạn, ở thư mục repo:

```bash
git add .
git commit -m "feat: add Docker image, Caddy stack and GitHub Actions deploy pipeline"
git push origin staging
```

Vào tab Actions của repo, theo dõi workflow **Deploy**. Job đầu build image và đẩy lên GHCR, job sau đồng bộ thư mục `deploy/` sang VPS rồi chạy script. Lần đầu mất khoảng 4 đến 6 phút.

Nếu job build báo lỗi 403 khi đẩy image, vào Settings, Actions, General, Workflow permissions và chọn Read and write permissions.

### A8. Seed dữ liệu ban đầu

Việc này chạy tay trên VPS, chỉ sau khi workflow báo thành công. Tạo alias để khỏi gõ lại lệnh dài:

```bash
ssh user@ip-vps
cat >> ~/.bashrc <<'EOF'
alias a2c='docker compose --env-file /opt/a2matex/.env.production --env-file /opt/a2matex/.env.deploy -f /opt/a2matex/deploy/docker-compose.prod.yaml'
EOF
source ~/.bashrc
```

Chạy hai job seed theo thứ tự:

```bash
a2c --profile seed run --rm seed-roles
a2c --profile seed run --rm seed-permissions
```

Job đầu tạo 3 role và tài khoản admin. Job sau quét toàn bộ route và gán hết cho role ADMIN.

Nếu chạy hai job này từ xa bằng `ssh ... 'bash -s' < script`, thêm `< /dev/null` vào cuối mỗi lệnh `run`, vì `docker compose run` sẽ đọc phần script còn lại từ stdin và script dừng ngay sau job đầu tiên.

### A9. Kiểm tra

```bash
curl https://api.a2matex.com/api/v1/health
```

Phải trả về `{"data":{"status":"ok",...},"statusCode":200}`.

```bash
curl -X POST https://api.a2matex.com/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"account":"<ADMIN_USERNAME>","password":"<ADMIN_PASSWORD>"}'
```

Phải trả về `accessToken` và `refreshToken`.

Tài liệu API dạng Swagger UI mở công khai tại `https://api.a2matex.com/api/v1/docs`. Bấm Authorize, dán access token để gọi thử các route có khóa ngay trên trang.

### A10. Truy cập Postgres và Redis từ máy cá nhân

Postgres qua Cloud SQL Auth Proxy bằng tài khoản Google, Redis qua SSH tunnel bằng khoá riêng.
Không mở thêm cổng nào trên VPS hay trên Cloud SQL. Thiết kế ở spec 004; phần Redis kế thừa
spec 003.

#### A10.1 Postgres: Auth Proxy cho dev

Chủ repo làm hai việc cho mỗi dev. Lệnh đầu trong Cloud Shell, lệnh sau trong Cloud SQL Studio
(database `a2matex`, user `postgres`), yêu cầu A5.5 đã chạy:

```bash
gcloud projects add-iam-policy-binding a2matex-prod \
  --member='user:<email Google của dev>' --role='roles/cloudsql.client'
```

```sql
CREATE ROLE <tên dev> LOGIN PASSWORD '<mật khẩu sinh ngẫu nhiên>' IN ROLE db_readonly CONNECTION LIMIT 5;
```

Dùng `db_readwrite` thay `db_readonly` khi chủ repo quyết định cho ghi. Gửi mật khẩu qua kênh
riêng, không dán vào chat lưu lâu dài.

Dev cài một lần trên máy mình, rồi mỗi lần làm việc chỉ chạy lệnh cuối:

```bash
brew install --cask google-cloud-sdk
brew install cloud-sql-proxy
gcloud auth login
cloud-sql-proxy --gcloud-auth --port 5433 a2matex-prod:asia-southeast1:a2matex-pg
```

GUI hoặc `psql` trỏ `127.0.0.1:5433`, database `a2matex`, user và mật khẩu riêng, SSL tắt ở
phía GUI vì proxy đã mã hoá và xác thực bằng IAM. Chạy backend cục bộ trên dữ liệu Cloud SQL:
`DATABASE_URL="postgresql://<tên dev>:<mật khẩu>@127.0.0.1:5433/a2matex?schema=public"`. Dev
không có role IAM thì proxy từ chối trước khi hỏi mật khẩu database.

#### A10.2 Redis: user tunnel trên VPS

Compose đã publish Redis lên `127.0.0.1:6379` của VPS, chỉ loopback. Tạo user `dbtunnel` không có
shell, chỉ được forward tới cổng đó:

```bash
sudo useradd --system --create-home --home-dir /home/dbtunnel --shell /usr/sbin/nologin dbtunnel
sudo install -d -m 0700 -o dbtunnel -g dbtunnel /home/dbtunnel/.ssh
sudo install -m 0600 -o dbtunnel -g dbtunnel /dev/null /home/dbtunnel/.ssh/authorized_keys
sudo install -m 0644 /opt/a2matex/deploy/ssh/70-dbtunnel.conf /etc/ssh/sshd_config.d/70-dbtunnel.conf
sudo sshd -t && sudo systemctl reload ssh
```

Giữ phiên SSH hiện tại mở, mở một phiên mới bằng khoá deploy để chắc vẫn vào được, rồi mới
đóng phiên cũ. Khoá của từng dev thêm bằng `deploy/scripts/db-access.sh tunnel-add` ở mục B
"Thêm và xoá người". Kiểm tra từ máy dev:

```bash
ssh -N -i ~/.ssh/a2matex-dbtunnel -L 6379:127.0.0.1:6379 dbtunnel@<IP VPS> &
redis-cli -h 127.0.0.1 -a '<REDIS_PASSWORD>' --no-auth-warning ping      # PONG
ssh -i ~/.ssh/a2matex-dbtunnel dbtunnel@<IP VPS> id                       # phải bị từ chối
kill %1
```

### A11. Thu log API lên Cloud Logging

App ghi mỗi request thành một dòng JSON ra stdout, kèm `traceId` trả về client qua header
`X-Trace-Id`. Ops Agent trên máy đọc file log của container rồi đẩy lên Cloud Logging, nhờ vậy
dán trace ID vào Logs Explorer là ra đúng bản ghi, không cần dựng lại lỗi ở máy local.

Không phải cấp IAM: service account mặc định của VM đã có scope `logging.write`. Muốn chắc thì
ghi thử một bản ghi, `200` là đủ quyền, `403` thì cấp `roles/logging.logWriter` cho service
account của máy:

```bash
TOKEN=$(curl -s -H "Metadata-Flavor: Google" \
  http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://logging.googleapis.com/v2/entries:write \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"logName":"projects/a2matex-prod/logs/probe","resource":{"type":"global"},"entries":[{"severity":"INFO","jsonPayload":{"message":"probe"}}]}'
```

Cài agent:

```bash
curl -sSO https://dl.google.com/cloudagents/add-google-cloud-ops-agent-repo.sh
sudo bash add-google-cloud-ops-agent-repo.sh --also-install
rm add-google-cloud-ops-agent-repo.sh
systemctl is-active google-cloud-ops-agent
```

Cấu hình thì **không chép tay**. Receiver phải trỏ đường dẫn tuyệt đối tới file log của container,
mà Compose cấp container ID mới mỗi lần tạo lại, nên cấu hình chép tay sẽ chết ngay sau lần deploy
kế tiếp và **không báo lỗi gì cả**: agent vẫn `active`, chỉ là không còn bản ghi mới. Vì vậy
`vps-deploy.sh` tự sinh `/etc/google-cloud-ops-agent/config.yaml` từ
`deploy/google-cloud-ops-agent.yaml` sau mỗi lần deploy, và chỉ restart agent khi đường dẫn đổi.

Lần đầu, trước khi có một lượt deploy mới, sinh cấu hình một lượt bằng tay:

```bash
LOG_PATH=$(docker inspect --format '{{.LogPath}}' a2matex-app)
sed "s|^\( *- \).*CONTAINER_ID.*|\1$LOG_PATH|" /opt/a2matex/deploy/google-cloud-ops-agent.yaml \
  | sudo tee /etc/google-cloud-ops-agent/config.yaml >/dev/null
sudo systemctl restart google-cloud-ops-agent
```

Kiểm bằng một request chạy được và một request hỏng, rồi tra từng `X-Trace-Id` trong Logs Explorer
của project `a2matex-prod` với `jsonPayload.traceId="<id>"`:

```bash
curl -is https://api.a2matex.com/api/v1/health        | grep -i x-trace-id
curl -is https://api.a2matex.com/api/v1/khong-ton-tai | grep -i x-trace-id
```

Mỗi ID phải ra **đúng một** bản ghi. Bản 404 có `severity` là `ERROR` và trường `error` là tên
exception. Severity hiện `Default` nghĩa là processor chưa chạy; `jsonPayload` còn nguyên key `log`
chứa cả chuỗi JSON nghĩa là mới parse được một tầng.

Cuối cùng xác nhận agent chết không kéo theo API. Trong lúc agent dừng, `docker logs a2matex-app`
vẫn là bản ghi dự phòng tại chỗ:

```bash
sudo systemctl stop google-cloud-ops-agent
curl -s -o /dev/null -w '%{http_code}\n' https://api.a2matex.com/api/v1/health   # phải 200
sudo systemctl start google-cloud-ops-agent
```

## B. Vận hành

### Deploy

Merge vào `staging`. Không phải làm gì thêm. Theo dõi ở tab Actions. Nhánh `main` không còn tự deploy; muốn đưa `main` lên thì merge nó vào `staging`.

Mỗi lần deploy thay ba container chạy từ cùng một image: `a2matex-app` (API),
`a2matex-cron` (job định kỳ, xem `specs/005-separate-cron-server/`) và
`a2matex-consumer` (Kafka handler). Script chờ cả ba báo healthy; container nào không lên được
thì deploy thất bại và in 50 dòng log cuối của đúng container đó.

### Deploy phần chia hoa hồng cho nhà phát hành

Spec: `specs/010-commission-split/`. Từ bản này, mỗi đơn hàng chia tiền giữa sàn và nhà phát hành,
và **tiền được cộng thẳng vào ví nhà phát hành** ngay trong giao dịch mua.

**Không cần chạy `seed-permissions` cho lần deploy này.** Hai route mới
(`GET /api/v1/publisher-earnings` và `.../summary`) gắn `@SkipPermissionCheck()`, và
`AccessTokenGuard` thoát trước bước kiểm quyền với những route như vậy, nên chúng chạy được mà
không cần bản ghi `Permission` nào. Lần deploy này cũng không gỡ route nào, nên bảng không bị lệch.

Chạy thừa còn **có rủi ro**: `seed-permissions` kết thúc bằng xoá cache role-permission, mà cache
đó không có hạn dùng nên đang che mọi grant đã mất của CUSTOMER/PUBLISHER. Ngày 2026-11-23 việc xoá
cache đã làm `POST /topups` trả 403 cho toàn bộ khách, vì grant của CUSTOMER biến mất từ trước mà
không ai biết.

Nếu vì lý do khác mà **phải** chạy nó trên production, kiểm trước xem có grant nào của role không
phải ADMIN đang bị xoá mềm mà không có bản `scope = OWN` thay thế:

```sql
SELECT r.name, p.method, p.path
FROM "RolePermission" rp
JOIN "Role" r ON r.id = rp."roleId"
JOIN "Permission" p ON p.id = rp."permissionId"
WHERE rp."deletedAt" IS NOT NULL AND r.name <> 'ADMIN' AND p."deletedAt" IS NULL;
```

Dòng nào hiện ra mà không có bản `scope = OWN` tương ứng thì phải khôi phục **trước**, nếu không
xoá cache xong là 403.

**Migration không đụng tới ví.** Nó điền 4 cột cho các đơn hàng cũ và ghi toàn bộ về phía sàn
(`publisherAmount = 0`), vì chưa đồng nào từng chạy vào ví nhà phát hành cho những đơn đó. Không có
câu `UPDATE "Profile"` nào, nên **không cần thao tác tiền nào trên production**. Kiểm tra sau khi
deploy nếu muốn chắc:

```sql
SELECT count(*) FROM "Order" WHERE "publisherUserId" IS NULL;          -- phải 0
SELECT count(*) FROM "Order"
 WHERE "commissionAmount" + "publisherAmount" <> "totalAmount";        -- phải 0
```

**Tỉ lệ hoa hồng** lấy từ `SystemSetting.COMMISSION_RATE_BPS` (mặc định 3000 = 30%), đổi được từ
Admin Portal mà không cần deploy. Nếu khóa đó hỏng thì **mọi đơn hàng mới sẽ bị từ chối** với
`503 Error.CommissionRateUnavailable` — cố ý, để không bao giờ chia sai tỉ lệ.

### Chuyển 3 giá trị ngân hàng SePay sang SystemSetting (làm một lần)

Spec: `specs/009-system-setting/`. Ba giá trị `SEPAY_BANK_ACCOUNT_NUMBER`, `SEPAY_BANK_NAME`,
`SEPAY_BANK_ACCOUNT_HOLDER` chuyển từ `.env.production` vào bảng `SystemSetting` để sửa được từ
Admin Portal. **Phải làm hai lần deploy riêng, không gộp.**

Migration tạo sẵn ba dòng nhưng để rỗng, vì SQL không đọc được biến môi trường. Script
`seed:settings` là chỗ duy nhất thấy được cả hai bên, nên nó phải chạy khi `.env.production` vẫn
còn ba biến đó.

**Deploy bước 1** — merge nhánh có migration và module. `.env.production` giữ nguyên ba biến.
Sau khi deploy xong, nạp giá trị vào bảng:

```bash
a2c --profile seed run --rm seed-settings
```

(`a2c` là alias ở mục A8. Nếu chạy từ xa qua `ssh ... 'bash -s' < script` thì thêm `< /dev/null`.)

Script in ra từng khóa kèm `filled from the environment` hoặc `already set, left alone`. Nó chỉ ghi
vào dòng đang rỗng nên chạy lại nhiều lần vô hại.

Xác minh trước khi đi tiếp — cả ba khóa phải có giá trị thật:

```bash
curl -s https://<domain>/api/v1/admin/system-settings \
  -H "Authorization: Bearer <access token admin>" | jq '.data.items[] | {key, value}'
```

Đạt khi ba khóa `SEPAY_BANK_*` đều có giá trị thật, không phải chuỗi rỗng:

```jsonc
{ "key": "SEPAY_BANK_ACCOUNT_NUMBER", "value": { "value": "0002031736402" } }
{ "key": "SEPAY_BANK_NAME",           "value": { "value": "MBBank" } }
{ "key": "SEPAY_BANK_ACCOUNT_HOLDER", "value": { "value": "TRAN XUAN DONG" } }
``` Nếu còn rỗng thì **dừng lại**, đừng làm bước 2.

**Deploy bước 2** — merge nhánh gỡ ba biến khỏi `src/shared/config.ts` và các file `.env*.example`,
rồi gỡ chúng khỏi `.env.production` trên VPS và dựng lại container.

Gộp hai bước lại thì lúc `seed:settings` chạy, ba biến đã bị gỡ khỏi `config.ts` và không còn gì để
đọc: ba dòng cấu hình sẽ vĩnh viễn rỗng và màn hình nạp tiền trả `503
Error.SepayBankTransferNotConfigured`.

Lưu ý thêm: từ bản này, **cả `a2matex-app` lẫn `a2matex-cron` đều từ chối khởi động** nếu một khóa
cấu hình đã khai báo bị thiếu dòng hoặc có giá trị không hợp lệ. Đây là cố ý — nó thay cho việc
`config.ts` fail lúc khởi động khi các giá trị này còn nằm trong biến môi trường. Nếu container
không lên sau một thay đổi cấu hình, xem log tìm dòng `System settings are missing or invalid`.

### Trước khi merge một migration vào staging

Chạy thử toàn bộ thư mục `prisma/migrations` trên một Postgres 17 tạm, vì migration viết tay có thể sai cú pháp mà Prisma không kiểm tra lúc tạo file. Ngày 2026-10-06 một dấu phẩy thừa đã làm deploy thất bại:

```bash
docker run -d --name pg-test -e POSTGRES_PASSWORD=t -e POSTGRES_DB=t postgres:17-alpine
sleep 5
for d in $(ls prisma/migrations | grep -v lock | sort); do
  docker exec -i pg-test psql -U postgres -d t -v ON_ERROR_STOP=1 -q < "prisma/migrations/$d/migration.sql" && echo "OK $d" || { echo "LỖI $d"; break; }
done
docker rm -f pg-test
```

### Sau khi thêm hoặc sửa route

Bắt buộc chạy lại seed permission, nếu không route mới trả 403 cho tất cả mọi người kể cả admin:

```bash
a2c --profile seed run --rm seed-permissions
```

Không chạy lại `seed-roles` trừ khi muốn đặt lại mật khẩu admin theo giá trị trong `.env.production`.

Script này cũng xóa cache phân quyền trong Redis. Guard đọc permission từ cache và cache không có hạn, nên nếu bỏ qua bước xóa thì route mới vẫn trả 403 dù database đã đúng. Khi cần xóa tay:

```bash
RP=$(grep -E '^REDIS_PASSWORD=' /opt/a2matex/.env.production | cut -d= -f2-)
for k in $(docker exec a2matex-redis redis-cli --no-auth-warning -a "$RP" --scan --pattern '*role_permissions*'); do
  docker exec a2matex-redis redis-cli --no-auth-warning -a "$RP" DEL "$k"
done
```

### Quay lui

1. Tìm tag muốn quay về. Mỗi lần deploy thành công in tag ở phần Summary của workflow, dạng `sha-1a2b3c4`. Hoặc xem danh sách ở trang Packages của org.
2. Vào tab Actions, chọn workflow Deploy, bấm Run workflow, điền tag vào ô `image_tag`, chạy.

Job build bị bỏ qua, job deploy kéo đúng tag đó về. Quay lui app không quay lui database.

### Xem trạng thái và log

```bash
a2c ps
a2c logs -f app
a2c logs -f cron                  # job định kỳ
a2c logs -f caddy
cat /opt/a2matex/.env.deploy      # tag đang chạy
```

Log của `cron` lúc khởi động liệt kê từng job: `[CronRunner] registered name=<job> schedule="<biểu thức>" source=<env|default> nextRun=<ISO>`; job bị tắt qua env hiện `disabled name=<job>`. Mỗi lần chạy có cặp dòng `started` / `finished ... durationMs=... outcome=success` (hoặc `failed ... outcome=error`, `skipped ... outcome=skipped` khi lần trước chưa xong). Muốn tắt tạm một job mà không deploy lại: đặt `CRON_<JOB>=off` trong `.env.production` rồi `a2c up -d cron`.

Log, CPU, số kết nối và truy vấn chậm của Postgres xem trong console Cloud SQL, trang instance
`a2matex-pg`, tab Logs và Query insights.

### Sao lưu và khôi phục

Cloud SQL tự sao lưu hằng ngày trong cửa sổ 03:00 sáng Việt Nam, giữ 7 bản, và lưu WAL để khôi
phục về bất kỳ thời điểm nào trong 7 ngày (point-in-time recovery). Không cần cron `pg_dump` trên
VPS nữa.

Trước một thao tác rủi ro, tạo bản sao lưu theo yêu cầu:

```bash
gcloud sql backups create --instance=a2matex-pg --description="truoc <viec sap lam>"
gcloud sql backups list --instance=a2matex-pg
```

Khôi phục: console SQL, instance `a2matex-pg`, tab Backups, chọn bản rồi Restore. Restore đè lên
instance làm app mất kết nối vài phút: `a2c stop app` trước, `a2c up -d app` sau. Muốn xem dữ liệu
tại một thời điểm mà không đụng instance đang chạy thì clone:

```bash
gcloud sql instances clone a2matex-pg a2matex-pg-recover --point-in-time='2026-10-20T02:30:00Z'
# xem xong thì xoá bản clone để khỏi tính tiền
gcloud sql instances delete a2matex-pg-recover
```

**Bản logical hằng tuần ra ngoài Google**, để không lệ thuộc một nhà cung cấp. Chạy từ VPS, đẩy
lên bucket R2. Cài `rclone` và cấu hình remote tên `r2` một lần bằng khoá R2 đang có trong
`.env.production` (`rclone config`, loại S3, provider Cloudflare):

```bash
sudo apt-get install -y rclone
mkdir -p /opt/a2matex/backups
crontab -e
```

```
0 4 * * 0 PGPASSWORD=$(grep -E '^POSTGRES_PASSWORD=' /opt/a2matex/.env.production | cut -d= -f2-) docker run --rm -e PGPASSWORD postgres:17-alpine pg_dump "postgresql://a2matex@<PRIVATE_IP>:5432/a2matex?sslmode=require" -Fc > /opt/a2matex/backups/db-$(date +\%F).dump && rclone copy /opt/a2matex/backups r2:<bucket>/db && find /opt/a2matex/backups -name 'db-*.dump' -mtime +28 -delete
```

Khôi phục bản logical vào một database rỗng (ví dụ khi dựng lại từ đầu) qua Auth Proxy trên
máy bạn:

```bash
pg_restore -h 127.0.0.1 -p 5433 -U a2matex -d a2matex --no-owner --no-acl db-2026-10-26.dump
```

### Vào Postgres từ máy bạn

Qua Cloud SQL Auth Proxy với tài khoản Google và role riêng, cài đặt một lần theo A10.1. Mỗi lần
làm việc:

```bash
cloud-sql-proxy --gcloud-auth --port 5433 a2matex-prod:asia-southeast1:a2matex-pg
psql "postgresql://<tên dev>@127.0.0.1:5433/a2matex"
```

Truy vấn nhanh không cần cài gì: Cloud SQL Studio trong console, đăng nhập bằng role riêng. Role
`a2matex` của app chỉ dùng cho app; `postgres` chỉ chủ repo dùng để quản trị. Trên VPS không còn
container Postgres; cần `psql` tại đó thì dùng image tạm như A5.6.

### Vào Redis từ máy bạn

Qua SSH tunnel lưu sẵn trong GUI, bằng khoá SSH riêng đã thêm ở mục "Thêm và xoá người":

- GUI (RedisInsight, Another Redis Desktop Manager, TablePlus): SSH host `<IP VPS>`, cổng
  22, user `dbtunnel`, private key của bạn; Redis host `127.0.0.1`, cổng 6379, mật khẩu là
  `REDIS_PASSWORD` trong `.env.production`. Lưu một lần, sau đó chỉ bấm kết nối.
- Dòng lệnh: `ssh -N -i ~/.ssh/a2matex-dbtunnel -L 6379:127.0.0.1:6379 dbtunnel@<IP VPS>`
  rồi `redis-cli -h 127.0.0.1 -a '<mật khẩu>'`.

User `dbtunnel` không có shell và chỉ forward được tới `127.0.0.1:6379`. Redis không nghe trên
IP public.

### Thêm và xoá người

**Postgres**: cấp role IAM và tạo role database theo A10.1. Thu hồi, lệnh đầu trong Cloud Shell,
phần SQL trong Cloud SQL Studio bằng user `postgres`:

```bash
gcloud projects remove-iam-policy-binding a2matex-prod \
  --member='user:<email>' --role='roles/cloudsql.client'
```

```sql
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '<tên dev>';
DROP OWNED BY "<tên dev>";
DROP ROLE "<tên dev>";
```

**Redis**: trên VPS, script `deploy/scripts/db-access.sh` quản lý khoá tunnel:

```bash
cd /opt/a2matex
deploy/scripts/db-access.sh tunnel-add <tên> "ssh-ed25519 AAAA... <tên>"
deploy/scripts/db-access.sh tunnel-list
deploy/scripts/db-access.sh tunnel-remove <tên>
```

Tên chỉ gồm a-z, 0-9, _, dài 3 tới 32. Dev tự tạo khoá cho tunnel:
`ssh-keygen -t ed25519 -f ~/.ssh/a2matex-dbtunnel -C <tên>` và gửi file `.pub`.

### Redis: phiên bản và vá lỗi

Mỗi deploy `compose pull` kéo `redis:7-alpine` mới và tạo lại container nếu image đổi, chấp nhận
để được vá tự động; Postgres do Cloud SQL vá trong cửa sổ bảo trì. Redis phải từ 7.4.6 trở lên (vá RediShell, tháng 10 năm
2025): không mở ra internet nhưng ai qua tunnel cũng là "đã đăng nhập" theo nghĩa của lỗi đó.

```bash
docker exec a2matex-redis redis-server --version
```

### Kafka: broker, topic và Kafka UI

Chi tiết thiết kế ở `specs/006-kafka-broker-deployment/`. Broker chạy nội bộ trong stack
(`kafka:29092`), không publish cổng nào; Kafka UI ở `https://kafka.a2matex.com` sau basic auth và
**chỉ đọc**.

**Bật lần đầu — hai lần deploy, không gộp.** Bật hàng đợi với `KAFKA_BROKERS` rỗng làm `app`,
`cron` **và** `consumer` cùng dừng lúc khởi động (`src/shared/config.ts` gọi `process.exit(1)` khi
nạp mã), mà `up -d` xoá container cũ trước khi chờ — đúng kiểu hỏng của hai lần gián đoạn
2026-10-06 và 2026-10-20. Lần một deploy broker với `KAFKA_ENABLED=false`, lần hai mới bật cờ.

Luôn validate trước khi thay container đang chạy, và nối bằng `&&`:

```bash
a2c run --rm --entrypoint node app -e "import('/app/dist/shared/config.js')" \
  && a2c up -d --remove-orphans
```

**Thêm topic mới**: khai báo cặp `X` và `X.dlq` trong `src/shared/constants/kafka.constant.ts`,
thêm vào vòng lặp của service `kafka-init` trong `deploy/docker-compose.prod.yaml`, rồi chạy lại
job đó. Không cần khởi động lại broker.

```bash
a2c run --rm kafka-init
a2c exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:29092 --list
```

**Đọc topic thư chết** (Kafka UI chỉ đọc nên xem được nhưng không phát lại được; quy trình phát
lại sẽ có cùng handler đầu tiên):

```bash
a2c exec kafka /opt/kafka/bin/kafka-console-consumer.sh \
  --bootstrap-server kafka:29092 \
  --topic production.submission.scan.requested.dlq \
  --from-beginning --formatter-property print.headers=true --timeout-ms 10000
```

Header `original-topic` cho biết tin đến từ đâu, `failure-reason` cho biết vì sao chết.

**Rollback**: đổi `KAFKA_ENABLED=true` thành `false` trong `/opt/a2matex/.env.production` rồi chạy
lại cặp lệnh validate `&&` deploy ở trên. Broker và UI vẫn chạy, vô hại. **Đừng xoá volume
`kafka-data`** — xoá là mất `__consumer_offsets`, tức vị trí đọc của mọi nhóm tiêu thụ.

**Ba bẫy đã kiểm chứng bằng thực nghiệm, đừng mất công tìm lại:**

1. **Hash basic auth phải nhân đôi mọi `$`.** Docker Compose nội suy biến trong cả `env_file` lẫn
   `--env-file`, nên `$2a$14$...` để thuần sẽ tới container dưới dạng `$2a$14` cụt và không ai
   đăng nhập được. Viết `$$2a$$14$$...`. Ngược lại `docker run --env-file` **không** nội suy nên
   nó hiện dạng `$$` — đừng lấy đó làm căn cứ để xoá bớt `$`. Kiểm đúng cách:

   ```bash
   a2c exec caddy printenv KAFKA_UI_PASSWORD_HASH   # phải thấy MỘT "$" mỗi nhóm
   ```

2. **Thêm biến môi trường mới cho Caddy buộc tạo lại container** (~1-2 giây mất kết nối): compose
   bơm `environment:` lúc tạo container chứ không phải lúc `exec`, nên `a2c exec caddy caddy
   validate` trong container cũ luôn báo `server block without any key`. Từ lần sau, khi chỉ sửa
   nội dung Caddyfile, dùng đường không gián đoạn:

   ```bash
   a2c exec caddy caddy validate --config /etc/caddy/Caddyfile \
     && a2c exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```

   Trước khi merge một Caddyfile đã sửa, luôn validate nó trong container dùng một lần ở máy cá
   nhân — xem `specs/006-kafka-broker-deployment/quickstart.md` §5.

3. **`ns1.zonedns.vn` cần `dig +time=6`.** Ở `+time=3` nó timeout nhưng bản ghi vẫn đúng; một lần
   timeout ngắn không có nghĩa là chưa lan truyền.

**Kiểm cổng**: dùng `docker port a2matex-kafka` (phải không in gì), **không** dùng cột `Ports` của
`a2c ps` — cột đó hiện `9092/tcp` từ `EXPOSE` của image kể cả khi không publish gì ra host.

### Gỡ VM cũ sau khi thay máy

Máy cũ `a2matex-vps` (`34.87.57.207`) nằm trong project `robust-habitat-505713-b6` của **tài khoản
Google cũ**, không phải project hiện tại. Tài khoản đó đã hết credit nên Google sẽ tự tạm dừng tài
nguyên; không bắt buộc làm gì. Nếu muốn dọn hẳn, đăng nhập console bằng tài khoản cũ, Cloud Shell:

```bash
gcloud config set project robust-habitat-505713-b6
gcloud compute instances delete a2matex-vps --zone=asia-southeast1-b
gcloud compute addresses delete a2matex-ip --region=asia-southeast1
```

Dữ liệu Postgres cũ nằm trong volume Docker trên đĩa máy đó và mất theo; đây là chủ ý của lần
dựng lại 2026-10-20. Muốn giữ một bản thì dump trước khi xoá, nếu máy còn chạy:

```bash
ssh -i ~/.ssh/a2matex-deploy deploy@34.87.57.207 \
  'docker exec a2matex-postgres pg_dump -U a2matex -d a2matex -Fc' > ~/a2matex-old-$(date +%F).dump
```

Bản ghi DNS `db.a2matex.com` của spec 003 (nếu đã tạo) không còn dùng, xoá tại zonedns.vn.

## B9. Sổ cái ví và tài khoản tiền của sàn (spec 011)

### B9.1 Một bước cố ý không nằm trong repo

> **Ngoại lệ với Nguyên tắc III.** Một bước có tác động dữ liệu được áp lên production
> **ngoài file migration đã commit**. Lý do và phạm vi ở mục Complexity Tracking của
> `specs/011-wallet-ledger/plan.md`.

Trước khi có sổ cái, quản trị viên đã đặt **15.994.000 ₫** thẳng vào hai ví. Hai ví đó là
**người dùng thật đang hoạt động** — 6 quyền truy cập còn hiệu lực, một trong hai đã nạp tiền
thật 6.000 ₫ — nên không xoá gì của họ. Thay vào đó, khoản đó được **ghi lại thành bút toán**:
hệ thống tự phát hành vào tài khoản của sàn, rồi hai lần chuyển khoản sang hai ví.

Bước ghi lại này (**B5**) **không nằm trong repo** vì nó hardcode UUID của hai người dùng thật
và của tài khoản quản trị viên production. Nó nằm ở `prod-apply.local.sql` tại gốc repo, đã
được `.gitignore` loại qua mẫu `*.local.sql`.

**Vì sao không tách ra chạy riêng được.** B5 cần bảng sổ cái đã tồn tại, nhưng phải chạy
**trước** hai chốt dừng. Chạy trước migration thì chưa có bảng; chạy sau thì migration đã dừng
ở chốt dừng rồi. Nên cả cụm phải đi trong **một transaction** — đó là lý do `prod-apply.local.sql`
chứa toàn bộ nội dung migration cộng B5, thay vì chỉ riêng B5.

#### Cách chạy, một lần, chỉ trên production

```text
1. Snapshot Cloud SQL trong console — không bỏ qua
2. Chạy prod-apply.local.sql qua Cloud SQL Auth Proxy hoặc container tạm trên VPS
3. npx prisma migrate resolve --applied 20261125100000_add_wallet_ledger
4. Thay container app
5. npm run seed:permissions + xoá cache
6. Chạy cả 5 truy vấn ở B9.3
```

Bước 3 là thứ làm Prisma coi migration đã áp dụng, nên lần `migrate deploy` sau không chạy lại.

**Đã chạy thử hai lần trên chính dữ liệu production** ngày 2026-11-25, dùng `ROLLBACK` thay
cho `COMMIT`: bốn phép đối soát ra 0 dòng, đẳng thức dòng tiền đúng
`36.000 + 15.994.000 = 15.701.000 + 329.000`. Lần thử đầu bắt được một lỗi thật trong B5 (biến
vòng lặp PL/pgSQL đụng tên alias bảng) — không thử thì migration đã gãy giữa chừng.

#### Mọi môi trường khác

**Không phải làm gì.** Database rỗng hay database của máy cá nhân không có khoản số dư không
giải thích được nào, nên `migrate deploy` với bản trong git chạy thẳng, hai chốt dừng đi qua
bình thường. Đã kiểm trên database local ngày 2026-11-25.

### B9.2 Thứ tự deploy

Khác thứ tự phát triển, và không đảo được:

**Lần đầu trên production**: theo B9.1, không dùng `migrate deploy`.

**Mọi lần sau, và mọi môi trường khác**:

```text
1. prisma migrate deploy
2. Thay container app
3. npm run seed:permissions  (tự quét controller, không phải sửa tay) + xoá cache
4. Chạy cả 5 truy vấn ở B9.3
```

Migration **chạy lại được**: các câu chèn có `ON CONFLICT DO NOTHING`.

**Nếu migration dừng kèm `RAISE EXCEPTION`**: đó là chốt dừng đang làm việc. Đọc danh sách
tài khoản nó in ra, quay lại B9.1, rồi chạy lại. **Không sửa migration để nó đi qua.**

### B9.3 Năm phép đối soát

Năm phép (a)(b)(c)(d)(f) phải trả về **0 dòng**. Phép (e) là bảng theo dõi, không phải phép kiểm.

```sql
-- (a) Ví người dùng khớp lịch sử của nó.
SELECT pr."userId", pr.balance,
       COALESCE(SUM(CASE w.direction WHEN 'CREDIT' THEN w.amount
                                     ELSE -w.amount END), 0) AS tu_so_cai
FROM "Profile" pr
LEFT JOIN "WalletTransaction" w ON w."userId" = pr."userId"
WHERE pr."deletedAt" IS NULL
GROUP BY pr."userId", pr.balance
HAVING pr.balance <> COALESCE(SUM(CASE w.direction WHEN 'CREDIT' THEN w.amount
                                                   ELSE -w.amount END), 0);

-- (b) Tài khoản của sàn khớp lịch sử của nó.
--     KHÔNG có bộ lọc deletedAt ở đâu cả — đó chính là lý do tiền của sàn nằm ở bảng
--     riêng thay vì ở một tài khoản người dùng dành riêng. Nếu nó là một người dùng thì
--     chỉ cần ai đó xoá mềm tài khoản ấy là nó rơi khỏi phép kiểm mà phép kiểm vẫn báo sạch.
SELECT sa.type, sa.balance,
       COALESCE(SUM(CASE w.direction WHEN 'CREDIT' THEN w.amount
                                     ELSE -w.amount END), 0) AS tu_so_cai
FROM "SystemAccount" sa
LEFT JOIN "WalletTransaction" w ON w."systemAccount" = sa.type
GROUP BY sa.type, sa.balance
HAVING sa.balance <> COALESCE(SUM(CASE w.direction WHEN 'CREDIT' THEN w.amount
                                                   ELSE -w.amount END), 0);

-- (c) Mỗi đơn: ba bút toán khớp CHÍNH ba cột trên Order.
--     So với cột trên đơn, không so ba bút toán với nhau: ba dòng khớp nhau mà cùng lệch
--     khỏi đơn thì vẫn là trôi dữ liệu.
--     LEFT JOIN, không phải JOIN: với INNER JOIN, một đơn KHÔNG có bút toán nào rơi khỏi
--     phép kiểm — đúng cái hỏng mà phép kiểm này sinh ra để bắt.
SELECT o.id, o."totalAmount", o."publisherAmount", o."commissionAmount"
FROM "Order" o
LEFT JOIN "WalletTransaction" w ON w."orderId" = o.id
GROUP BY o.id, o."totalAmount", o."publisherAmount", o."commissionAmount"
HAVING SUM(CASE WHEN w.type = 'PURCHASE'   THEN w.amount ELSE 0 END) <> o."totalAmount"
    OR SUM(CASE WHEN w.type = 'EARNING'    THEN w.amount ELSE 0 END) <> o."publisherAmount"
    OR SUM(CASE WHEN w.type = 'COMMISSION' THEN w.amount ELSE 0 END) <> o."commissionAmount";

-- (d) Mỗi lần chuyển khoản có đúng hai chân và hai chân bằng nhau.
SELECT "transferId"
FROM "WalletTransaction"
WHERE "transferId" IS NOT NULL
GROUP BY "transferId"
HAVING SUM(CASE direction WHEN 'CREDIT' THEN amount ELSE -amount END) <> 0
    OR count(*) <> 2;

-- (e) BÁO CÁO DÒNG TIỀN.
SELECT
  (SELECT COALESCE(SUM("receivedAmount"), 0) FROM "TopUpTransaction"
    WHERE "creditedAt" IS NOT NULL)                       AS tien_mat_vao,
  (SELECT COALESCE(SUM(amount), 0) FROM "WalletTransaction"
    WHERE type = 'COMMISSION')                            AS hoa_hong_thu_duoc,
  (SELECT COALESCE(SUM(amount), 0) FROM "WalletTransaction"
    WHERE type = 'ISSUED_CREDIT')                         AS tien_tu_phat_hanh,
  (SELECT COALESCE(SUM(balance), 0) FROM "Profile"
    WHERE "deletedAt" IS NULL)                            AS no_voi_nguoi_dung,
  (SELECT balance FROM "SystemAccount"
    WHERE type = 'PLATFORM_REVENUE')                      AS so_du_vi_san,
  -- Tien da roi HE THONG that su: chi don da duoc danh dau da chi.
  (SELECT COALESCE(SUM(amount), 0) FROM "WithdrawalRequest"
    WHERE status = 'PAID')                                AS da_chi_that,
  -- Tien da roi VI nha phat hanh nhung VAN NAM trong tai khoan ngan hang cua cong ty.
  (SELECT COALESCE(SUM(amount), 0) FROM "WithdrawalRequest"
    WHERE status IN ('PENDING','APPROVED'))               AS dang_cho_chi;

-- (f) Don chua hoan khop voi so cai. Phai tra ve 0 dong.
SELECT tu_don, tu_so_cai FROM (
  SELECT
    (SELECT COALESCE(SUM(amount),0) FROM "WithdrawalRequest"
      WHERE status NOT IN ('CANCELLED','REJECTED'))                  AS tu_don,
    (SELECT COALESCE(SUM(amount),0) FROM "WalletTransaction"
      WHERE type = 'WITHDRAWAL')
    - (SELECT COALESCE(SUM(amount),0) FROM "WalletTransaction"
      WHERE type = 'WITHDRAWAL_REVERSAL')                            AS tu_so_cai
) x WHERE tu_don <> tu_so_cai;
```

Đẳng thức của (e) phải đúng:

```text
tien_mat_vao + tien_tu_phat_hanh − da_chi_that
    = no_voi_nguoi_dung + so_du_vi_san + dang_cho_chi
```

**HAI túi, không phải một số hạng.** Bản nháp cũ của tài liệu này ghi `− tien_da_chi_rut`
vào vế trái, coi lúc TẠO đơn là lúc tiền rời hệ thống. Đó là **sai**: trừ ví nhà phát hành
ngay lúc tạo đơn làm `no_voi_nguoi_dung` giảm xuống trong khi công ty **vẫn đang giữ nguyên
số tiền mặt đó** cho tới lúc chuyển khoản thật. Dùng bản một số hạng thì sổ sách báo thiếu
đúng bằng tổng các đơn chưa chi — một đơn nằm chờ một tuần là sổ sai suốt một tuần.

Đẳng thức cân ở cả ba bước chuyển: **tạo đơn** (`no_voi_nguoi_dung` giảm X, `dang_cho_chi`
tăng X — hai vế không đổi); **huỷ đơn** (ngược lại); **chi tiền** (`dang_cho_chi` giảm X,
`da_chi_that` tăng X — cả hai vế cùng giảm X).

Khi chưa có đơn rút tiền nào, cả hai túi bằng 0 và đẳng thức quy về đúng dạng cũ.

`tien_tu_phat_hanh` là tổng các lần quản trị viên bơm tiền vào tài khoản của sàn — tiền
không có đồng nào vào ngân hàng đối ứng. Con số này phải nhỏ và phải luôn nhìn thấy; nó
tăng là có người đã tạo thêm nghĩa vụ không có tiền mặt đỡ sau lưng.

Truy vấn (a) và (b) **sẽ** hiện ra tài khoản nào bị đổi số dư bằng lệnh trực tiếp. Đó là
tính năng, không phải lỗi.

### B9.4 Quản trị viên cộng tiền bị từ chối 422

`Error.SystemAccountInsufficientFunds` nghĩa là tài khoản của sàn không đủ tiền — **không
phải sự cố**. Ở giai đoạn đầu khi hoa hồng còn ít, đây là trạng thái bình thường.

Xử lý: gọi `POST /api/v1/admin/system-account/issue-credit` để bơm tiền vào tài khoản của
sàn trước, kèm lý do. Mỗi lần bơm làm `tien_tu_phat_hanh` ở (e) tăng lên, nên cân nhắc.

## B10. Đơn rút tiền cho nhà phát hành (spec 012)

Đường tiền **ra** đầu tiên của hệ thống. Hai migration, không có biến môi trường mới, và dòng
cấu hình `WITHDRAWAL_MIN_AMOUNT` do chính migration `INSERT` nên không phải seed gì.

**KHÔNG chạy `seed-permissions` cho lần deploy này.** Bốn route mới (`POST /withdrawals`,
`GET /withdrawals/me`, `GET /withdrawals/:id`, `POST /withdrawals/:id/cancel`) đều gắn
`@SkipPermissionCheck()` nên chạy được mà không cần bản ghi `Permission` nào. Chạy thừa còn có
rủi ro: script kết thúc bằng xoá cache role-permission, mà cache đó không có hạn dùng nên đang
che mọi grant đã mất của CUSTOMER/PUBLISHER — ngày 2026-11-23 chính việc xoá cache này đã làm
`POST /topups` trả 403 cho toàn bộ khách.

**Hai migration phải chạy theo thứ tự và không gộp được.** File đầu chỉ có
`ALTER TYPE ... ADD VALUE` cho `WITHDRAWAL` và `WITHDRAWAL_REVERSAL`; file sau dùng chính hai
giá trị đó trong `WalletTransaction_accountKind_check`. Prisma bọc mỗi file trong một
transaction và PostgreSQL không cho dùng giá trị enum vừa thêm trong cùng transaction.

**Migration viết lại hai ràng buộc đang có trên `WalletTransaction`** (`accountKind_check` và
`source_check`), nên Postgres sẽ validate lại toàn bộ dòng cũ. Kiểm trước khi deploy — cả hai
phải ra **0 dòng**:

```sql
SELECT count(*) FROM "WalletTransaction" WHERE NOT (
     (type IN ('TOPUP','EARNING')            AND direction='CREDIT' AND "userId" IS NOT NULL)
  OR (type = 'PURCHASE'                      AND direction='DEBIT'  AND "userId" IS NOT NULL)
  OR (type IN ('COMMISSION','ISSUED_CREDIT') AND direction='CREDIT' AND "systemAccount" IS NOT NULL)
  OR (type = 'ADMIN_GRANT'                   AND direction='DEBIT'  AND "systemAccount" IS NOT NULL)
  OR (type = 'ADMIN_GRANT'                   AND direction='CREDIT' AND "userId" IS NOT NULL));

SELECT count(*) FROM "WalletTransaction" WHERE NOT (
     (type='TOPUP' AND "topUpTransactionId" IS NOT NULL AND "orderId" IS NULL)
  OR (type IN ('PURCHASE','EARNING','COMMISSION') AND "orderId" IS NOT NULL AND "topUpTransactionId" IS NULL)
  OR (type IN ('ADMIN_GRANT','ISSUED_CREDIT') AND "orderId" IS NULL AND "topUpTransactionId" IS NULL));
```

**Cửa sổ deploy an toàn**: `migrate` chạy trước khi đổi container (`vps-deploy.sh:65`), nên app
cũ chạy một lúc với ràng buộc mới. Không sao — Prisma client của app cũ không biết cột
`withdrawalRequestId` nên không bao giờ ghi nó, và cột để NULL thì mọi nhánh ràng buộc đều cho qua.

**Sau khi deploy xong**, chạy lại sáu phép đối soát ở B9.3 — nay có thêm phép (f), và phép (e)
đã đổi sang dạng hai túi. Log khởi động phải in `Validated 5 system setting(s)` (trước là 4).

## B11. Quản trị viên duyệt đơn rút tiền và xem sổ cái (spec 013)

**KHÔNG có migration.** Spec 012 đã khai sẵn đủ 5 trạng thái và các cột `bankTransferRef`,
`rejectionReason`, `processedById`, `processedAt`. Lần deploy này thuần tầng ứng dụng —
`prisma migrate diff` phải báo `No difference detected` cả trước lẫn sau.

**BẮT BUỘC chạy `seed-permissions`** — ngược hẳn với spec 012:

```bash
a2c --profile seed run --rm seed-permissions < /dev/null
```

Bảy route mới (4 duyệt đơn + 3 đọc sổ cái) đều **gác quyền thật**, không dùng
`@SkipPermissionCheck()`, vì chúng đọc và sửa dữ liệu của người khác nên không có danh tính
người gọi nào để lọc theo. Không chạy seed thì **quản trị viên cũng nhận 403**.

Thao tác này xoá cache phân quyền (không có hạn dùng) — thứ từng làm lộ sự cố 403 ngày
2026-11-23. Kiểm trước khi chạy, phải ra **0 dòng**:

```sql
SELECT r.name, p.method, p.path
FROM "RolePermission" rp
JOIN "Role" r ON r.id = rp."roleId"
JOIN "Permission" p ON p.id = rp."permissionId"
WHERE rp."deletedAt" IS NOT NULL AND r.name <> 'ADMIN'
  AND NOT EXISTS (
    SELECT 1 FROM "RolePermission" rp2 JOIN "Permission" p2 ON p2.id = rp2."permissionId"
    WHERE rp2."roleId" = rp."roleId" AND rp2."deletedAt" IS NULL AND p2."deletedAt" IS NULL
      AND p2.path = p.path AND p2.method = p.method);
```

Kiểm ngày 2026-11-27 ra 6 dòng, chia làm hai nhóm **khác hẳn nhau**:

- **3 dòng là tên route cũ đã biến mất** (`/statics/images`, và `/products/{productId}/lifecycle`
  viết `{}` thay vì `:`) — bản thân dòng `Permission` cũng đã bị xoá mềm. Vô hại.
- **3 dòng còn lại trỏ vào route ĐANG SỐNG**: `GET /publishers`,
  `GET /publishers/:publisherAccountId`, `PATCH /publishers/:publisherAccountId/status` —
  ba route quản trị trong `publisher.controller.ts`, không có `@SkipPermissionCheck()`.
  Vai trò `PUBLISHER` từng được cấp rồi bị thu hồi ngày **2026-11-24 06:56**, và **không có
  bản thay thế nào** (khác với 4 grant `/products`, `/projects` bị thu hồi để thay bằng bản
  `scope = OWN` — xem ghi chú "quyền trùng path là cặp scope").

Thu hồi 3 quyền đó là **đúng**: một nhà phát hành không được liệt kê, soi chi tiết và **khoá**
nhà phát hành khác. Việc thu hồi **đã có hiệu lực** — `seed-permissions` chạy gần nhất ngày
**2026-11-25 08:35:10**, sau mốc thu hồi 11-24, và lần chạy nào cũng xoá sạch cache của **mọi**
vai trò. Cache hiện tại đã dựng lại không còn 3 grant đó, nên lần seed này **không thu hồi thêm
gì của ai** — đó là lý do chạy an toàn, không phải vì cả 6 dòng đều là route chết.

> Cách đọc mốc seed gần nhất: `SELECT max("createdAt") FROM "Permission" WHERE scope IS NULL`.
> **Phải lọc `scope IS NULL`** — seeder chỉ tạo quyền không giới hạn, nên dòng `scope = OWN` là
> INSERT tay và **không** chứng minh seed đã chạy. Hai dòng `GET /launcher/products` và
> `GET /products/:productId/package-download` tạo ngày 2026-11-27 đều là `scope = OWN`; đọc
> nhầm chúng thành dấu vết seed sẽ cho mốc trễ hơn thực tế gần hai ngày.

### Phạm vi thu hồi của seeder, và giới hạn cứu nó

`syncPermissions` xoá mềm `Permission` nào có `method+path` **không còn trong mã nguồn được
build**, và câu `rolePermission.updateMany` đi kèm **không lọc theo vai trò** — nó thu hồi grant
của `CUSTOMER`, `PUBLISHER`, tất cả. Nghe thì ảnh hưởng của lần seed do **image đang deploy**
quyết định chứ không do DB.

Nhưng truy vấn nạp dữ liệu lọc **`scope: null`**:

```ts
const permissionsInDb = await prisma.permission.findMany({
  where: { deletedAt: null, scope: null },
});
```

Nên **dòng `scope = OWN` nằm ngoài tầm với của seeder hoàn toàn** — không bị xoá, và cũng không
được tính là "đã có" khi thêm mới. Toàn bộ quyền `OWN` cấp tay cho `CUSTOMER`/`PUBLISHER` miễn
nhiễm với mọi lần seed, kể cả seed từ nhánh thiếu commit.

Đo trên prod 2026-11-27 từ nhánh `feat/withdrawal-admin` (lúc đó chậm 2 commit so với `staging`,
thiếu PR #55 `feat/launcher-products`): **0 `Permission` bị xoá, 0 grant bị thu hồi**, kể cả
`GET /api/v1/launcher/products` vì dòng đó là `scope = OWN`.

Vẫn nên merge `staging` trước khi build — nhưng vì lý do thông thường (không deploy nhánh chậm
hơn `staging`), không phải vì an toàn phân quyền.

**Cách kiểm đúng** (chạy trước mỗi lần seed): quét route từ chính nhánh sắp build, đối chiếu với
`Permission WHERE "deletedAt" IS NULL AND scope IS NULL`; dòng nào không khớp `method+path` là
sắp bị xoá, kèm theo mọi grant của nó.

**Lần seed này cũng cấp luôn 4 route của spec 012** (`POST /withdrawals`, `GET /withdrawals/me`,
`GET /withdrawals/:id`, `POST /withdrawals/:id/cancel`) — kiểm 2026-11-27: bảng `Permission` chưa
có dòng nào khớp `%withdrawal%`, đúng như dự kiến vì spec 012 cố ý không chạy seed. Bốn route đó dùng `@SkipPermissionCheck()` nên vẫn chạy như cũ với nhà phát
hành; bản ghi quyền chỉ để đúng Nguyên tắc II.

**Sau khi deploy**:

1. Log khởi động phải có 7 dòng `Mapped {/api/v1/admin/withdrawals…}` và
   `Mapped {/api/v1/admin/wallet-transactions…}`
2. Gọi `GET /api/v1/admin/wallet-transactions/reconciliation` bằng tài khoản quản trị viên —
   đây là cách nhanh nhất thay cho việc chạy tay sáu truy vấn ở B9.3, và số liệu phải **khớp
   tuyệt đối** với chúng
3. Gọi bằng tài khoản nhà phát hành để xác nhận trả **403**

**Lưu ý nghiệp vụ cho người bấm duyệt**: duyệt chi là công ty bỏ tiền thật ra. Trước khi bấm,
mở `GET /api/v1/admin/users/:userId/wallet` xem tiền của nhà phát hành đó từ đâu — tính đến
2026-11-27, tiền mặt thật vào hệ thống là **36.000đ** trong khi tiền tự phát hành để thử nghiệm
là **15.994.000đ**, nên phần lớn số dư trong ví nhà phát hành chưa từng có tiền thật đi vào.

## B12. Tách ví mua hàng / ví bán hàng (spec 014)

Sau spec này `Profile.balance` chỉ còn là **ví mua hàng** (tiền nạp, tiêu được, **không rút
được**), và cột mới `Profile.earningBalance` là **ví bán hàng** (tiền bán được, tiêu được **và**
rút được). Đơn rút tiền từ nay chỉ rút từ ví bán hàng.

### B12.1 Hai việc PHẢI làm TRƯỚC khi merge

**1. Dọn sạch đơn rút tiền đang treo.** Migration sẽ **tự dừng** nếu còn đơn `PENDING` hoặc
`APPROVED`, và `migrate deploy` hỏng nghĩa là deploy dừng, container cũ vẫn chạy — hỏng an toàn.
Nhưng đừng để nó dừng: duyệt hoặc từ chối hết trước.

```sql
SELECT id, "publisherUserId", amount, status FROM "WithdrawalRequest"
 WHERE status IN ('PENDING','APPROVED');
```

Lý do kỹ thuật: tiền của các đơn đó **đã bị trừ khỏi ví cũ**. Nếu bị từ chối *sau* khi tách ví,
nó sẽ hoàn vào **ví bán hàng** — tức là biến tiền nạp thành tiền rút được, đúng cái lỗ spec này
sinh ra để bịt.

**2. Báo phía giao diện — CÓ HAI chỗ phá hợp đồng, không phải một.**

| Chỗ | Kiểu phá | Hậu quả nếu quên |
|---|---|---|
| `GET /profiles/me` thêm `earningBalance` | **Ngầm** | Giao diện cũ đọc `balance` làm "số dư của bạn" sẽ hiển thị **THIẾU** tiền của nhà phát hành, **không báo lỗi gì** |
| 4 API rút tiền: `balanceAfter` → `earningBalanceAfter` | Không ảnh hưởng | Đã kiểm: giao diện chưa bao giờ đọc trường này |
| `GET /admin/wallet-transactions` thêm `userWallet` | **Ràng buộc thứ tự** | Hợp đồng phía giao diện đòi key này phải CÓ MẶT |

**THỨ TỰ DEPLOY BẮT BUỘC: backend TRƯỚC, giao diện SAU.** Lên ngược lại thì trang sổ cái quản
trị viên vỡ vì thiếu `userWallet`.

Thay đổi phía giao diện đã làm xong trong repo `a2matex-marketplace-fe` (chưa commit).

### B12.1b Ràng buộc mới là NOT VALID — và phải giữ nguyên như vậy

`WalletTransaction_accountKind_check` được thêm bằng `NOT VALID`. Đây không phải chỗ tiết kiệm
thời gian, mà là điều kiện để migration chạy được:

- Migration **không dời đồng nào**, nên tiền bán hàng cũ vẫn nằm ở ví mua hàng, và bước backfill
  gắn nhãn `MAIN` cho **mọi** dòng cũ — kể cả `EARNING`, `WITHDRAWAL`, `WITHDRAWAL_REVERSAL`.
- Nhưng bảng tổ hợp lại nói `EARNING` phải ở ví `EARNING`. Hai điều đó mâu thuẫn trên dữ liệu cũ.
- Không có `NOT VALID`, Postgres quét toàn bảng lúc thêm ràng buộc và ném **23514** trên bất kỳ
  database nào từng có một đơn bán hàng hoặc một lần rút tiền. Production chắc chắn rơi vào ca
  này (xem B12.4). **Đã tái hiện được: chỉ một dòng `WITHDRAWAL` cũ là `migrate deploy` hỏng.**

`NOT VALID` **vẫn ép đủ với mọi dòng ghi mới** — đã kiểm: dòng mới `WITHDRAWAL` vào ví mua hàng
và `ADMIN_GRANT` vào ví bán hàng đều bị database từ chối.

⚠️ **ĐỪNG chạy `ALTER TABLE ... VALIDATE CONSTRAINT`** cho ràng buộc này. Nó sẽ hỏng, vì đúng lý
do trên. Dòng cũ được bảo lưu có chủ ý.

Hệ quả khi đọc sổ cái: một dòng `EARNING` ghi **trước** ngày deploy sẽ hiện nhãn ví **MAIN**.
Đó là sự thật, không phải lỗi dữ liệu — tiền đó thật sự đang nằm ở ví mua hàng.

### B12.2 Không cần seed permission

Spec này **không thêm route nào** — chỉ thêm trường, thêm một tham số lọc, đổi tên hai trường
trả về. Khác spec 013, lần này **không phải chạy `seed-permissions`** và không có rủi ro 403.

### B12.3 Sau khi deploy

1. Mở bảng đối soát quản trị viên. Đẳng thức nay là
   `tiền mặt + tự phát hành = ví mua + ví bán + ví sàn`, và response có thêm hai con số
   `owedMain` / `owedEarning`.
2. Phép kiểm (a) nay tính **riêng từng ví** — một dòng lệch sẽ chỉ đích danh ví nào của ai.
3. Kiểm nhanh bằng SQL: mọi số dư cũ phải ở nguyên ví mua hàng.

```sql
SELECT count(*) AS phai_bang_0 FROM "WalletTransaction"
 WHERE "userId" IS NOT NULL AND "userWallet" <> 'MAIN'
   AND "createdAt" < '<thoi diem deploy>';
SELECT SUM("earningBalance") AS vi_ban_ngay_sau_deploy FROM "Profile";  -- phải là 0
```

### B12.4 Một khoản đã chấp nhận mất

Quyết định ngày 2026-12-09: **không chuyển đổi dữ liệu cũ**. Khoảng **13.400đ** tiền bán hàng
của 3 đơn ngày 27/11 sẽ nằm ở ví mua hàng và **vĩnh viễn không rút được**. Vì `ADMIN_GRANT` chỉ
cộng được vào ví mua hàng, **không có đường sửa trong hệ thống**. Đây là lựa chọn có chủ ý, đổi
lấy việc migration không dời một đồng nào.

---

## C. Sự cố thường gặp

| Triệu chứng | Nguyên nhân thường gặp | Xử lý |
| --- | --- | --- |
| Job deploy fail ở bước chờ healthy | biến môi trường sai hoặc migration lỗi | script đã in 50 dòng log cuối của migrate và app ngay trong Actions |
| App khởi động rồi thoát ngay | thiếu hoặc sai biến | `a2c logs app`, thông báo liệt kê đúng tên biến |
| Container `a2matex-cron` không healthy, khởi động lại liên tục | biểu thức cron trong một biến `CRON_*` sai, hoặc hai job trùng tên | `a2c logs cron`: dòng `[CronBootstrap]` nêu đúng tên biến và giá trị sai. Sửa `.env.production` rồi `a2c up -d cron`. API không bị ảnh hưởng bởi lỗi này |
| Mọi request trả 403 dù token hợp lệ | chưa seed permission cho route mới, hoặc cache phân quyền còn bản cũ | chạy `seed-permissions`, script tự xóa cache; nếu vẫn 403 thì xóa cache tay theo lệnh ở mục B |
| `curl` tên miền trả 502 | `HOST` trong env là `localhost`, hoặc app chưa lên | sửa `HOST=0.0.0.0`, `a2c logs app` |
| Caddy không xin được chứng chỉ | DNS chưa trỏ, hoặc cổng 80 bị chặn | `dig`, `ufw status`, `a2c logs caddy` |
| IP trong log là IP nội bộ Docker | `TRUST_PROXY` không phải `1` | sửa env, `a2c up -d app` |
| Job build fail 403 khi push image | workflow chưa có quyền ghi package | Settings, Actions, General, Read and write permissions |
| Job deploy fail ở rsync hoặc ssh | khóa hoặc user sai, hoặc thư mục chưa tồn tại | thử `ssh -i ~/.ssh/a2matex-deploy user@ip 'ls /opt/a2matex'` từ máy bạn |
| Job deploy fail ở bước Applying database migrations | SQL trong migration lỗi, thường là viết tay chưa chạy thử | app cũ vẫn chạy, không mất dịch vụ. Sửa file SQL, rồi trên máy ảo đánh dấu migration hỏng là đã hoàn tác: `IMAGE_TAG=<tag mới> a2c run --rm migrate npx prisma migrate resolve --rolled-back <tên migration> --config prisma7.config.ts`, sau đó push lại |
| `ssh deploy@ip` bị Permission denied trên Google Cloud | OS Login đang bật nên metadata ssh-keys bị bỏ qua | `gcloud compute instances add-metadata <VM> --metadata enable-oslogin=FALSE` |
| Tên miền không vào được dù `ufw` đã mở | thiếu firewall rule ở lớp VPC | xem lại lệnh tạo rule `a2matex-allow-web` ở A0 |
| Job deploy fail ở Applying database migrations với lỗi kết nối tới `10.x` (timeout, `ECONNREFUSED`) | Private Service Access chưa có, instance chưa bật Private IP, hoặc IP trong `DATABASE_URL` sai | `gcloud sql instances describe a2matex-pg`, xem lại A5.2 và A5.3. Job `migrate` phải nằm trên mạng `edge` trong compose vì mạng `backend` không có đường ra |
| App hoặc migrate báo `no pg_hba.conf entry ... no encryption` | thiếu `sslmode=require` trong `DATABASE_URL` | sửa env, `a2c up -d app` |
| App báo `self-signed certificate in certificate chain` | thiếu `uselibpqcompat=true` trong `DATABASE_URL`, driver `pg` xác minh chứng chỉ theo CA hệ thống | thêm tham số, `a2c up -d app` |
| `remaining connection slots are reserved` | `db-g1-small` giới hạn khoảng 50 kết nối; nhiều dev mở GUI cùng lúc | hạ `CONNECTION LIMIT` của role dev, hoặc nâng tier |
| Auth Proxy báo 403 hoặc `permission denied` | tài khoản Google chưa có `roles/cloudsql.client`, hoặc chưa `gcloud auth login` | xem A10.1 |
| Dev bị `password authentication failed` qua proxy | role chưa tạo hoặc sai mật khẩu | tạo lại role trong Cloud SQL Studio theo A10.1 |
| Logs Explorer không có bản ghi mới dù agent `active` | `include_paths` còn trỏ container ID cũ sau khi container bị tạo lại | deploy lại để `vps-deploy.sh` tự sinh cấu hình, hoặc chạy tay lệnh `sed` ở A11 |
