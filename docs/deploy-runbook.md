# AWS 部署 Runbook(roadmap P5,CDK 版)

> 架构:**ECS Fargate 双服务**(web + worker)+ ALB(只挂 web)+ **S3**(制品)
> + **Neon**(现有库不动)+ SSM(secrets)。区域 us-east-1(与 Neon 同区)。
> 基础设施全部在 `infra/` 的一个 CDK stack 里 —— 镜像构建/推送、ECR、IAM、
> ALB、证书、DNS 记录都由 `cdk deploy` 一条命令完成。
> 预估成本:Fargate ≈ $15-20/月 + ALB ≈ $16/月 + S3/日志 ≈ $1。
>
> Secrets 永远不进代码:你只负责把它们放进 SSM(§2),CDK 只引用参数名。

## 0. 本地预检(10 分钟,全免费)

- [ ] `npm install`(根目录)
- [ ] `npx tsc --noEmit` && `npx tsx scripts/queue-selftest.mts`(17/17)
- [ ] `npx tsx scripts/credits-selftest.mts --db`(**11/11** — run #17 修复后待复验)
- [ ] Neon SQL Editor 清一下旧测试数据:
      `DELETE FROM credit_holds WHERE user_id LIKE 'user_selftest_%';`
      `DELETE FROM credit_ledger WHERE user_id LIKE 'user_selftest_%';`
- [ ] **Docker Desktop 启动着**(`cdk deploy` 要本地构建两个镜像)
- [ ] git 提交所有变更

## 1. 账号 / CLI / 域名(一次性)

- [ ] AWS 账号 + IAM 用户,`aws configure`(region `us-east-1`)
- [ ] `aws sts get-caller-identity` 返回你的账号 → 通
- [ ] 域名:OAuth 回调必须 https。**Route53 里要有 hosted zone**(买一个
      ~$13/年,或把现有域名的一条子域托管过来)。没域名也能先部 HTTP
      staging(§3),但登录测不了。

## 2a. S3 制品桶(一次性,stack 外——开关机不丢数据)

> 桶和 Neon/SSM 一样是**常驻状态**,故不进 CDK stack:`cdk destroy` 拆计算,
> 简历制品原地不动。名字必须是 `resume-tailor-artifacts-<账号ID>`
> (或部署时 `-c bucket=自定义名` 保持一致)。

- [ ] ```bash
  B=resume-tailor-artifacts-762252289287
  aws s3api create-bucket --bucket $B --region us-east-1
  aws s3api put-public-access-block --bucket $B \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  ```

## 2. SSM secrets(一次性,7 条;Stripe 的 4 条留到 §6)

- [ ] Neon 控制台拿两条连接串:**pooled**(host 带 `-pooler`)与 **direct**:
  ```bash
  P=/resume-tailor
  aws ssm put-parameter --type SecureString --name $P/DATABASE_URL_POOLED  --value 'postgres://...-pooler.../neondb?sslmode=require'
  aws ssm put-parameter --type SecureString --name $P/DATABASE_URL_DIRECT  --value 'postgres://...(直连).../neondb?sslmode=require'
  aws ssm put-parameter --type SecureString --name $P/ANTHROPIC_API_KEY    --value 'sk-ant-...'
  aws ssm put-parameter --type SecureString --name $P/AUTH_SECRET          --value "$(openssl rand -base64 32)"
  aws ssm put-parameter --type SecureString --name $P/GOOGLE_CLIENT_ID     --value '....apps.googleusercontent.com'
  aws ssm put-parameter --type SecureString --name $P/GOOGLE_CLIENT_SECRET --value '...'
  ```
  (第 7 条 AUTH_SECRET 上面已生成;Stripe 的 4 条**不要**现在建占位符 ——
  CDK 用 `-c stripe=1` 开关控制注入,没有占位符陷阱。)

## 3. CDK 部署

- [ ] ```bash
  cd infra && npm install
  npx cdk bootstrap        # 每个账号/区域一次
  ```
- [ ] **快速 HTTP staging**(可选,验证栈本身;没有域名/证书):
  ```bash
  npx cdk deploy
  ```
  输出里拿 `AlbUrl` → `curl <AlbUrl>/api/health` 应为 `{"ok":true,...}`。
  ⚠️ HTTP 模式登录不可用(Google 不接受非 localhost 的 http 回调)。
- [ ] **正式(HTTPS + 域名)**:
  ```bash
  npx cdk deploy -c domain=resume.你的域名.com -c zone=你的域名.com
  ```
  CDK 自动:申请 ACM 证书(DNS 验证)、建 443 监听 + 80 跳转、写 Route53
  A 记录。首次要等证书验证,可能 5-10 分钟。
  > 部署顺序已内建:worker 先起(负责建表/迁移),web 后挂健康检查。

## 4. 首启验收(staging 验收 = held 分翻正)

- [ ] `curl https://<domain>/api/health` → `{"ok":true,"db":true,...}`
- [ ] Google Cloud 控制台 → OAuth client → 添加重定向 URI:
      `https://<domain>/api/auth/callback/google`;consent screen 如是
      Testing,把你的 Google 账号加进 test users
- [ ] 本地出邀请码(直连 Neon):`npm run invite:create -- 5`
- [ ] 无痕窗口 → `https://<domain>` → /signin → 邀请码 + Google 登录 ✓(P2 翻正)
- [ ] /account 贴入 master.json / resume.html / style.css / character 并保存
- [ ] **端到端**:贴 JD → tailor → 完成;S3 桶出现 `resumes/...` 对象、预览
      可见、PDF 导出成功(P3 队列 held 分翻正);中途取消一次、同 JD 重复
      提交看 deduped 提示
- [ ] CloudWatch 日志组 `/ecs/...` 两个都有正常输出(worker:`ready — waiting for jobs`)

## 5. 日常更新部署 & 开关机

**更新**:代码改完 `cd infra && npx cdk deploy -c domain=... -c zone=...`
(镜像重建/推送、滚动更新全自动;web 零停机。)

**开关机(按需上线模式)** —— 常驻状态(Neon 数据、S3 制品、SSM secrets、
Route53 域名)全在 stack 外,随便拆:

| 操作 | 命令 | 效果 / 月费 |
|---|---|---|
| 关机 | `npx cdk destroy` | 全拆,**$0**;数据无损 |
| 开机 | `npx cdk deploy -c domain=... -c zone=...` | ~10 分钟可用(含证书重签几分钟) |
| 半关(少用) | `aws ecs update-service --cluster <见输出> --service <web/worker> --desired-count 0` | 秒级停;但 ALB 继续走表 ≈ $16.5/月 |

成本参考(**默认已是 Fargate Spot**,计算约 3 折):开机状态 ≈ **$25/月**
(ALB $16.5 + Spot 计算 ~$8);`-c ondemand=1` 切回按需 ≈ $44/月。
Spot 的代价:任务偶尔被回收——worker 无感(队列重投递 + 幂等,天生抗中断),
web 会有几十秒 502 后自愈,beta 可接受。
朋友要用 → 开机一条命令;不用 → destroy 归零,自己本地 `npm run dev` 照旧
(本地连同一个 Neon,数据视图一致)。

## 6. Stripe(可选,启用计费时)

- [ ] Stripe Dashboard(先测试模式):建两个 **one-time** price
      (50/200 credits);Webhooks → Add endpoint:
      `https://<domain>/api/billing/webhook`,事件 `checkout.session.completed`
- [ ] 写入 4 条 SSM:
  ```bash
  P=/resume-tailor
  aws ssm put-parameter --type SecureString --name $P/STRIPE_SECRET_KEY         --value 'sk_test_...'
  aws ssm put-parameter --type SecureString --name $P/STRIPE_WEBHOOK_SECRET     --value 'whsec_...'
  aws ssm put-parameter --type SecureString --name $P/STRIPE_PRICE_PACK_STARTER --value 'price_...'
  aws ssm put-parameter --type SecureString --name $P/STRIPE_PRICE_PACK_PLUS    --value 'price_...'
  ```
- [ ] 重新部署并打开注入开关:
      `npx cdk deploy -c domain=... -c zone=... -c stripe=1`
- [ ] `/billing` → 测试卡 4242 买包 → 余额到账;跑一单 tailor → 出 debit
      (P4 held 分翻正)

## 7. k6 压测(P5 收尾)

- [ ] 切 mock(不烧真 token):
      `npx cdk deploy -c domain=... -c zone=... -c stripe=1 -c mock=1`
- [ ] `k6 run -e BASE=https://<domain> scripts/load/k6-tailor.js`
      (429 场景见脚本头注释;worker 并发默认 2,可 `-c concurrency=4` 调)
- [ ] 结果(enqueued/deduped/completed/failed/429/p95)记入
      `docs/production-roadmap.md` §A
- [ ] 去掉 `-c mock=1` 重新 deploy 恢复真实模式

## 8. 上线开关复核

- [ ] 防滥用兜底:stack 已带 `USER_MONTHLY_TOKEN_CEILING=2000000`;billing
      未开期间建议在 `infra/bin/app.ts` 的 `commonEnv` 加
      `USER_MONTHLY_RUN_LIMIT: "30"` 再 deploy
- [ ] Neon PITR 开启确认;(可选)本地 cron 定期 `npm run db:snapshot`
- [ ] CloudWatch 两个日志组各建 `ERROR` metric filter + 告警邮箱
- [ ] (可选)队列积压告警:worker 每 60s 打一行
      `[worker] depth queued=N active=M`(`QUEUE_DEPTH_LOG_SEC` 调频率,0 关)。
      日常 `aws logs tail /ecs/resume-tailor... --follow | grep depth` 肉眼看;
      要告警就在 worker 日志组建 metric filter,pattern
      `[..., queued_label, queued_val, ...]` 或简单点用
      `%queued=[1-9][0-9]*%` 匹配非零积压 → 阈值告警
- [ ] Gmail 集成不动(个人功能,consent screen 保持 Testing)

## 故障排查速查

| 症状 | 先看 |
|---|---|
| `cdk deploy` 卡在镜像构建 | Docker Desktop 是否在跑;Apple Silicon 首次 buildx 拉基础镜像较慢 |
| web 任务反复重启 | `/ecs/` web 日志;十有八九是 SSM 参数名打错(名字须与 §2 完全一致) |
| health 200 但页面 500 | AUTH_SECRET/GOOGLE_* 是否齐;APP_URL 是否 https 域名 |
| tailor 卡在 queued | worker 日志;`DATABASE_URL_DIRECT` 是否可达 |
| PDF 导出报错 | web 日志有 "Could not find Chrome" → 镜像层损坏,重新 deploy |
| SSE 频繁断 | 正常(55s 有界重连);报错才查 ALB idle timeout(默认 60s,勿调低) |
| S3 AccessDenied | task role 权限由 CDK 授,一般是桶名被手改过;`cdk diff` 看漂移 |
| 证书一直 pending | Route53 zone 是否真的托管该域名(NS 记录生效了吗) |
| destroy 报 capacity provider in use / DELETE_FAILED | 等 1-2 分钟服务排水完,`aws cloudformation delete-stack --stack-name ResumeTailor` 重试;还卡就加 `--retain-resources Cluster3DA9CCBA`(纯配置资源,无实体无费用)。删完用 `aws elbv2 describe-load-balancers` + `aws ecs list-clusters` 确认全空。(2026-07-10 起的新栈已内建删除顺序修复,一般不会再遇到) |
