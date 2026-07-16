# 调研:24 小时新岗位板块的数据源可行性(2026-07)

> 结论先行:**LinkedIn 此路不通(官方封闭 + 抓取有真实法律风险),但根本不需要它**——
> 岗位数据的上游是各公司的 ATS,而主流 ATS 全部有公开免鉴权 JSON API;
> 广度用聚合器补。推荐两层架构,起步成本 $0。

## 1. LinkedIn:官方关门,抓取有先例级风险 ❌

- 官方 Jobs/Talent API 只对认证合作伙伴(ATS 厂商)开放,**2018 年起未再向第三方
  发放数据类 API**;没有自助申请通道,价格不公开。
- 抓取的前车之鉴:**Proxycurl**(靠抓 LinkedIn 做到 $10M ARR)2025 年 1 月被
  LinkedIn/Microsoft 起诉,7 月关停并删除全部数据。hiQ 案确立的"公开数据可抓"
  原则,挡不住"假账号/绕登录"指控 + 无限法务预算。
- 关键洞察:LinkedIn 上 90% 的岗位是从公司 ATS 同步过去的——**从上游拿同样的数据,
  合法且更新更快**。

## 2. 大厂 career page = ATS 公开 JSON API ✅(核心通路)

主流 ATS 全部提供**无鉴权、官方、免费**的 job board JSON:

| ATS | 端点 | 备注 |
|---|---|---|
| Greenhouse | `GET boards-api.greenhouse.io/v1/boards/{company}/jobs?content=true` | 官方公开;带 `updated_at` |
| Lever | `GET api.lever.co/v0/postings/{company}?mode=json` | 支持 team/location 过滤;带 `createdAt` |
| Ashby | `GET api.ashbyhq.com/posting-api/job-board/{org}?includeCompensation=true` | 薪资字段最全 |
| SmartRecruiters / Recruitee | 同类公开端点 | |
| Workday | `POST {tenant}.wd{N}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` | **非官方**但通用;有 Akamai 反爬,单 IP 高频会被断;`postedOn` 字段可做 24h 过滤 |

- 谁用什么:创业公司/中厂大量用 Greenhouse/Lever/Ashby(OpenAI、Anthropic、
  Stripe、Databricks…);财富 500 多用 Workday(Walmart、Target、大量银行)。
- 自研门户的大厂(Amazon `amazon.jobs/en/search.json`、Google
  `careers.google.com/api/v3/search`、Microsoft `gcsservices.careers.microsoft.com`、
  Meta GraphQL)也有非官方 JSON 端点——**能用但随时会改**,按"每家一个适配器 +
  失败降级"处理。
- 24h 过滤:各端点都带发布/更新时间戳,客户端过滤即可。

## 3. 聚合器 API(广度层)

| 服务 | 价格 | 24h 过滤 | 备注 |
|---|---|---|---|
| **Adzuna** | 官方免费 key(~25 req/min, 250/day) | `max_days_old=1` ✅ | 起步首选,零成本 |
| **JSearch**(RapidAPI) | 免费层很小,付费按量 | `date_posted=today` ✅ | 源是 Google for Jobs(覆盖 LinkedIn/Indeed/Glassdoor 的公开索引) |
| **Fantastic Jobs** | ~$1/1000 岗位(RapidAPI/Apify) | 承诺 <2h 延迟 ✅ | 54 个 ATS + 20 万 career sites,即"帮你把第 2 节做好了" |
| **TheirStack** | 免费额度 + $59/mo 起 | 90% tech 岗 24h 内收录 | 35 万站点 |
| **hiring.cafe** | 无官方 API;Apify 三方 ~$1.25/1k | ✅ | 46 个 ATS,数据干净 |
| Indeed / ZipRecruiter | 已关闭公开 API / 仅合作伙伴 | — | 不考虑 |

## 4. 推荐架构(贴合现有系统)

**两层数据源 + 复用现有 pipeline 骨架:**

> ⚠️ 触发方式已改为按钮式每日批次(见 §5.6 拍板),下图的"定时任务"仅作为
> 部署状态下的可选自动化保留。

```
[触发: /leads 刷新按钮(主)| pg-boss 9am cron(部署时可选)]
   ├── 层1 精度: 目标公司清单(~50-200家) → Greenhouse/Lever/Ashby 直连
   │            (免费、准实时、零封锁风险;Workday 公司限流轮询)
   └── 层2 广度: Adzuna(免费)或 JSearch,关键词 = master.json 的 skills
        ↓
   去重(normalize(company+title) 哈希,复用 util/id.normalize)
        ↓
   匹配打分:先词法(master.json keywords 命中率,零成本)
            → 词法 top-N 才进 LLM 相似度(复用 jd-analyzer 的套路,控 token)
        ↓
   新表 job_leads(url, company, title, posted_at, source, match_score, jd_text)
        ↓
   新板块 UI:/leads,按 match_score 排序,单击直接把 JD 灌进现有 tailor 流程 ←— 杀手闭环
```

- **成本**:起步 $0(Adzuna 免费层 + ATS 直连);要更全再加 Fantastic Jobs
  (~每天几千岗位 = 每月几美元)。
- **合规**:全部走官方公开端点或授权 API,不碰 LinkedIn/Indeed 页面抓取。
- **与现有系统的契合点**:worker 定时消费(pg-boss `schedule` 已在 worker 开启)、
  quota/credits 体系天然管住 LLM 打分成本、tailor 一键接管选中的岗位。

## 5. 工程审查补遗(2026-07-15,开工前必读)

> 第 1-4 节是调研结论;本节是工程审查挖出的坑。**按原文直接开工会在
> 以下六处返工**,每处给出定案。

### 5.1 "24h 内"的时间语义 —— 原文最大的坑

上游时间戳**不可信,不能作为"新岗位"判据**:

- Greenhouse 列表端点给的是 `updated_at` —— 任何编辑都会刷新,三个月前的老岗位
  改个错别字就会"重新变新"(假阳性)。
- Workday 的 `postedOn` 是**展示字符串**("Posted Today"/"Posted 2 Days Ago"),
  不是 ISO 时间,解析依赖 locale,且 repost 会重置。
- 聚合器的 posted 时间是它们自己的发现时间,与源头有偏差。

**定案:以我们自己的 first-seen 为准。** 每次抓取 upsert `(source, external_id)`,
首次见到 = `first_seen_at`;"24h 新岗位" ≡ `first_seen_at > now()-24h`。
上游时间戳只存档作参考(`posted_at_claim`)。
推论:①**冷启动问题**——每个数据源第一次抓取会把全部存量标成"新",必须有
per-source 的 `baseline_done` 标记,首轮只建档不进新列表;②消失检测——本轮
抓到的 id 集合与上轮差集 → `closed_at`(岗位下线也是有用信号)。

### 5.2 数据获取的真实工程量(原文低估处)

- **board token ≠ 公司名**:Greenhouse/Lever/Ashby 的 token 要逐家发现(试拼 URL
  或从 career page 链接反解)。需要一张**公司注册表**:
  `lead_sources(company, ats_type, token/tenant, enabled, last_ok_at,
  consecutive_failures)` —— 连续失败 N 次自动禁用 + 在管理页可见,否则某家改版后
  静默漏抓。公司还会**迁移 ATS**(Lever→Greenhouse 常见),失败告警就是发现时机。
- **Fargate 出口 IP 是 AWS 段**:Workday 的 Akamai 和部分站点对数据中心 IP 更狠。
  ATS 官方公开 API(GH/Lever/Ashby)对云 IP 友好;**Workday 从云上抓大概率被断**。
  定案:MVP 不做 Workday(见 §5.7 决策 3)。
- **载荷体积**:`content=true` 会把整个 board 的 JD HTML 一次拉回(大公司数 MB)。
  定案:列表抓取**不带 content**,只对"新 id"再逐个取详情——带宽和解析成本降一个
  数量级。HTML 需要 unescape + 转纯文本(复用 `resume/html-text.ts`)。
- **Adzuna 的 description 是截断摘要(~500 字符),不是全文 JD**。这直接影响闭环:
  tailor 需要全文。定案:聚合器渠道的 lead 标记 `jd_complete=false`,点"tailor"时
  引导用户粘贴全文(或仅 ATS 直连渠道支持一键 tailor)。**JSearch 通常有全文**,
  这是它相对 Adzuna 的真正优势,不只是配额差异。
- **礼貌抓取**:每 host 间隔 ≥1s + 抖动、诚实 UA、30s 超时、每源独立 try/catch
  (一家挂不能带崩整轮)、每源 zod schema 校验 + 失败样本落盘(复用 debug-dump 模式)。

### 5.3 数据模型(定稿供 review)

```
lead_sources: id, company, ats_type, token, enabled, baseline_done,
              last_ok_at, consecutive_failures, created_at
job_leads:    id, source_kind(ats_gh|ats_lever|ats_ashby|adzuna|jsearch),
              source_id(FK lead_sources, nullable for聚合器),
              external_id, company, title, locations jsonb, remote bool,
              url, jd_text(nullable), jd_complete bool,
              posted_at_claim(nullable), first_seen_at, last_seen_at,
              closed_at(nullable), canonical_hash,  -- normalize(company+title+loc)
              created_at
              UNIQUE(source_kind, external_id); INDEX(first_seen_at), (canonical_hash)
lead_scores:  lead_id FK, user_id, lexical_score real, llm_score real(nullable),
              reasons jsonb, status(new|viewed|dismissed|tailored),
              application_id(nullable, tailored 后回填), scored_at
              PK(lead_id, user_id)
```

要点:**job_leads 是全局数据,打分是 per-user 的**(多租户下每人 master.json 不同)
——原文完全没提这个维度,直接把 score 放 job_leads 上就得返工。
跨源去重靠 `canonical_hash`(同岗位 Adzuna 和 GH 各来一条 → UI 按 hash 合并,
ATS 版本优先)。**保留策略**:未互动的 lead 30 天清理(Neon 免费层 0.5GB,
广度抓取一天可进几千条,不清会撑爆);`tailored/dismissed` 的保留。

### 5.4 抓取与打分的队列编排

- **独立 pg-boss 队列**(`leads_fetch`、`leads_score`),不与 tailor 队列混——
  慢抓取不能挡付费 tailor 单;两队列各自并发配置。cron 用 pg-boss `schedule`
  (worker 是唯一 supervised 实例,已开 schedule,零新增基建)。
- 抓取作业按 source 拆(singletonKey=source id 防重叠),每小时一轮、批内串行+间隔。
- **打分两级**:词法(master.json keywords 命中,免费,全量)→ 阈值/top-N 才进
  LLM。LLM 打分是新 prompt → 按项目惯例开 `prompts/lead-score-v1.ts`;
  usage 记入 `usage_ledger`(自生成 uuid jobId,不与唯一索引冲突);
  新 env `LEADS_LLM_DAILY_CAP`(默认 50/天)做硬顶,防广度源爆量刷钱。
- 聚合器截断文本会**系统性压低词法分**——对 `jd_complete=false` 的 lead 用
  标题+摘要归一化打分(分母取实际文本长度),或单独阈值。

### 5.5 UI 与闭环细节

- `/leads`:按 llm_score→lexical_score 排序,过滤器(remote/source/score),
  行动作 = 查看原文 / dismiss / **一键 tailor**(仅 `jd_complete=true`)。
- 一键 tailor 直接调现有 `enqueueTailor`,`lead_scores.application_id` 回填;
  入队前撞 `app_user_company_role_unique` 时提示"已 tailor 过此岗位"。
- 空态/新用户:功能默认关(设置页开关),开了才为该 user 跑打分——控成本。

### 5.6 触发模型 —— 已拍板(2026-07-15):按钮式每日一抓 ✅

**AJ 决策:不做常驻爬虫。** 手动按钮触发(预期每天 ~9:00 一次),一次抓取必须
产出**高质量精选 20 条**:JD 契合度优先、时间最新优先、绝对不重复。

这消解了原开关机冲突(worker 不需要常开;本地 `npm run dev+worker` 就能用,
部署状态下可加 pg-boss `schedule` 的 9am cron 作为可选自动化)。同时改变了
数据形态:从"持续流水"变成"**每日批次(daily batch)**"。

**每日精选流水线(单次触发内完成):**

```
POST /api/leads/refresh(幂等:当天已有批次 → 直接返回,force=true 才重抓)
  → pg-boss 入队 leads_refresh(独立队列;SSE/轮询进度,复用 tailor 的模式)
  worker 内:
  1. 拉取:注册表全部 ATS 直连 + 广度源(按钮模型下请求量很小,
     JSearch 免费层 ~200 req/月都够 1 次/天 × 数条查询)
  2. 去重(三层):
     a. (source, external_id) 撞历史库 → 丢弃(昨天见过的今天绝不再出现)
     b. canonical_hash 批内跨源合并(ATS 版本优先,jd_complete=true 优先)
     c. 与 applications 表撞 company+role → 标记"已申请过"
  3. 新鲜度过滤:上游 posted 声称 < 48h(宽进)∧ 历史库未见(严出)
  4. 词法打分(master.json keywords,免费,全量)→ 取 top ~50
  5. LLM 契合度打分(lead-score-v1 prompt,~50 次小调用 ≈ $0.1/次触发)
  6. 排序:llm_score 降序,同分按 posted/first_seen 最新优先 → **取 20**
  7. 落库:job_leads 全量建档(含未入选的,供明天去重),
     入选 20 条写 daily_pick(batch_id = 当天日期 + userId)
  → /leads 页展示当日批次;dismiss/tailor 动作同 §5.5
```

要点:历史库(job_leads)是去重记忆,**必须全量落库而不只存 20 条**,否则明天
会把今天的第 21-50 名当新岗位重复端上来。冷启动也自然解决:第一批就是第一天的
精选,无 baseline 问题。

### 5.7 决策记录

1. **打分范围**:保留 §5.3 多租户 schema(打分只在用户触发刷新时为该用户跑,
   成本天然按人计,不用简化)。— 按审查建议
2. **广度源**:按钮模型下请求量小,**JSearch 优先**(有全文 → 支持一键 tailor),
   Adzuna 免费 key 作为补充/备胎。— 按审查建议
3. **Workday**:MVP 排除(Akamai + 云 IP 问题),大厂覆盖先靠 GH/Lever/Ashby
   系公司。— 按审查建议
4. **触发模型**:按钮式每日一抓,精选 top-20(§5.6)。— AJ 拍板 2026-07-15

### 5.8 尚待验证(动手时确认)

- Adzuna 免费层实际配额与美国岗位覆盖(申请 key 试拉一周)
- Greenhouse 公开 API 的实际限速(社区口径 ~50 req/10s,批内串行即可规避)
- 目标公司清单里 GH/Lever/Ashby 的 token 命中率(决定清单建设成本)
- LLM 打分单价实测(预筛后 <50 JD/天 ≈ $0.1/天,用 ANTHROPIC_MOCK 先跑通全链路)

### 5.9 验证/测试清单(按项目惯例)

- 每源录一份真实 JSON fixture → zod 解析回归(schema 漂移第一时间红)
- 幂等自测:同一响应连跑两次 → 0 新 lead、0 重复分
- 批次幂等:同日二次点按钮(无 force)→ 返回既有批次,不重抓不重扣费
- 跨日去重:今日第 21-50 名(落库未入选)明日不得重现为"新"
- 排序稳定性:llm_score 同分时严格按时间最新优先(浮点比较加 epsilon)
- 打分纯函数(词法归一化)进 queue-selftest
