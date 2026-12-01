# ShibaPlan 信息仪表盘实用脚本

本目录包含可直接搭配 ShibaPlan「信息」仪表盘使用的通用脚本（遵循 `shibaplan-info/v1` 协议）。所有个人参数均通过 ShibaPlan 卡片的自定义参数（`SHIBA_PARAM_*`）注入，不在脚本内硬编码隐私信息；历史记录自动保存在仓库外的 `$env:SHIBA_DATA_DIR\metrics-history\`。

## 1. B站粉丝数监控 (`bilibili-fans.ps1`)
- **功能**：获取指定 B站账号的实时粉丝数、今日涨跌、关注数及近期趋势折线。
- **卡片参数配置（推荐在 ShibaPlan 卡片编辑页 -> 自定义参数中配置）**：
  - `uid`：你的 B站数字 UID（或个人主页链接 `https://space.bilibili.com/<uid>`）
  - `name`（可选）：指标显示名称，默认 `B站粉丝`
- **命令行直接测试**：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/bilibili-fans.ps1 -Uid 123456
  ```

## 2. SSL 证书到期监控 (`check-ssl.ps1`)
- **功能**：检查一个或多个域名的 TLS 证书有效期，剩余天数 `<= 7` 天、已过期或校验异常时自动以红色文本告警；悬停可查看颁发机构、生效/过期时间等详情。
- **卡片参数配置**：
  - `targets`（可选）：待检查域名或 URL，多个用逗号或分号分隔
  - `warning_days`（可选）：告警阈值天数，默认 `7`
- **命令行直接测试**：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-ssl.ps1 -Targets "example.com"
  ```

## 3. AI 模型能力与热门趋势榜 (`ai-model-rankings.ps1`)
- **功能**：直接输出符合 `shibaplan-info/v1` 协议的多区块卡片数据，聚合 **Artificial Analysis API v2**（支持 Free 层接口自动回退与 Intelligence Index v5 Engineering 指标，包含模型能力基准、吞吐速度、延迟、定价）与 **OpenRouter API**（公开模型目录 + Data API `rankings-daily` 真实用户用量与趋势）；卡片内自带可点击 **Tabs 标签栏**，无需改参数即可瞬时切换所有有数据的榜单（编程 / 能力 / 综合 / Agent / 速度 / 性价比 / 用量 / 趋势 / 上下文），同时保留 KPI 概览、Sparkline 趋势折线与悬停详情浮窗。
- **卡片参数配置（推荐在 ShibaPlan 卡片编辑页 -> 自定义参数中配置）**：
  - `aa_api_key`（可选）：Artificial Analysis API Key（获取地址 `https://artificialanalysis.ai/insights`）
  - `openrouter_api_key`（可选）：OpenRouter API Key（获取地址 `https://openrouter.ai/settings/keys`，未配置时仍可读取 OpenRouter 公开模型目录）
  - `sort`（可选）：默认选中的榜单 Tab，可选 `coding | intelligence | overall | agentic | usage | trending | speed | value | context | auto`，默认 `coding`（编程榜）
  - `limit`（可选）：每个榜单展示条数，支持 `1~200` 或 `all`（最多 200 条），默认 `15`
  - `days`（可选）：OpenRouter 趋势统计回溯天数，默认 `14`
  - `category`（可选）：OpenRouter 场景分类筛选（如 `programming`、`science`、`finance`、`legal`）
  - `view`（可选）：主榜单视图 `list`（默认，带悬停详情与链接）或 `table`（紧凑表格）
- **命令行直接测试**：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ai-model-rankings.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ai-model-rankings.ps1 -Sort speed -Limit all -View table
  ```

## 隐私与 Git 隔离说明
- 本目录中的脚本与 `extensions/shibaplan-companion/` 均只保留通用代码，可安全纳入 Git 版本控制。
- 运行产生的历史曲线（`*.history.json`）、本地配置备份（`*.local.json`）、Cookie/密钥文件及浏览器数据目录（`browser-data/`、`.chrome-profile/`）已在 `.gitignore` 中被忽略，不会被提交到 Git。
