# 📚 ToraWatch Cloud — 1 分钟极速同人本补货监控（Google Cloud 一键部署模板）

24 小时运行在 **Google Cloud 东京区域（asia-northeast1）**，每 **1 分钟** 准点巡检，自带极简中文可视化面板与 **iPhone Bark 强提醒**（穿透勿扰 + 30 秒连续响铃 + 点击直达商品页），实测可抢在官方到货邮件之前收到提醒！

- **支持站点**：虎穴（Toranoana，含合单周期推荐 `月2 / 週1 / 毎度便`）、BOOTH（免费直连）；Melonbooks / Fromagee（可选填日本住宅 HTTP / SOCKS5 代理）。
- **费用说明**：`min-instances=0` 自动休眠，日常单人监控基本全部落在 Google Cloud **Always Free 永久免费额度** 内（净费用约 `$0.00/月`；建议在结算后台设一个 `$1` 预算提醒更安心）。
- **隐私与安全**：纯监控公开库存、**不登账号、不自动下单**；服务设为私密权限，仅本人通过 Cloud Shell 网页预览访问，Bark 密钥与代理加密存放在 Google Secret Manager。

---

## 🚀 一键部署教程（3 步搞定）

### 第 1 步：打开 Google Cloud Shell
1. 进入 Google Cloud 控制台，新建（或选中）一个项目，记住你的 **项目 ID**；
2. 点击页面右上角的 **Cloud Shell** 终端图标打开云端终端。

### 第 2 步：拉取模板并一键初始化部署
把下面两行粘贴进 Cloud Shell 回车（把 `你的项目ID` 换成你自己的项目 ID，把仓库地址换成你自己的模板地址）：

```bash
git clone https://github.com/yangweiing/torawatch-cloud-template.git && cd torawatch-cloud-template
PROJECT_ID=你的项目ID bash setup.sh
```

> 首次部署会提示授权并构建镜像，大约需要 **2～3 分钟**，看到 `✅ 全部部署完成！` 即成功。

### 第 3 步：打开 ToraWatch 可视化管理面板
1. 在 Cloud Shell 中运行：
   ```bash
   gcloud run services proxy torawatch-cloud --region=asia-northeast1
   ```
2. 点击 Cloud Shell 右上角的 **「网页预览」图标 → 「在端口 8080 上预览」**；
3. 在打开的 ToraWatch 面板里：
   - 填好你的 **Bark 密钥** 点「保存 Bark 并测试」，确认手机响铃；
   - 在「添加商品」里贴上想蹲的 **虎穴 / BOOTH** 商品链接，点「加入监控」即可！

---

## 🔧 后续更新代码
如果以后你修改了 `monitor/` 里的代码，只需在 Cloud Shell 中运行：
```bash
cd ~/torawatch-cloud-template && bash release.sh
```
