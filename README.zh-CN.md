<p align="center"><img src="src-tauri/icons/icon.png" width="76" alt=""></p>
<h1 align="center">QuickAskAI</h1>
<p align="center"><strong>想到，就问。</strong></p>

<p align="center">
  <a href="https://github.com/jeffy26/QuickAskAI/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/jeffy26/QuickAskAI?style=flat-square"></a>
  <a href="https://github.com/jeffy26/QuickAskAI/releases"><img alt="发布文件总下载量" src="https://img.shields.io/github/downloads/jeffy26/QuickAskAI/total?style=flat-square"></a>
  <a href="https://github.com/jeffy26/QuickAskAI/actions/workflows/release.yml"><img alt="桌面版构建状态" src="https://img.shields.io/github/actions/workflow/status/jeffy26/QuickAskAI/release.yml?style=flat-square&amp;label=build"></a>
  <a href="LICENSE"><img alt="MIT 开源协议" src="https://img.shields.io/github/license/jeffy26/QuickAskAI?style=flat-square"></a>
</p>
<p align="center">
  <a href="https://github.com/jeffy26/QuickAskAI/releases/latest"><strong>下载 Windows、macOS 或 Linux 版</strong></a> ·
  <a href="README.md">English</a> ·
  <a href="docs/guide.zh-CN.md">使用指南</a> ·
  <a href="https://github.com/jeffy26/QuickAskAI/issues">反馈问题</a>
</p>

QuickAskAI 是一款免费开源的桌面 AI 助手。用已有的网页账号就能和 **DeepSeek、千问（Qwen）、豆包（Doubao）** 对话，**无需 API Key**。

在 Windows 和 Linux 上按 **Ctrl + Alt + Space**，在 macOS 上按 **Control + Option + Space**，随时唤起窗口。粘贴截图，问完按 **Esc** 回到手头的工作。AI 会在后台继续回答，完成后提醒你。

### 50 秒看懂 QuickAskAI

https://github.com/user-attachments/assets/d4a141c2-2361-45e1-a6fd-f2af8fec0cdd

## 交接对话，换个 AI 接着聊

把车票截图发给 DeepSeek，问问能不能赶上年夜饭。再让豆包帮你给妈妈写一句话。换了 AI，也不用复制整段聊天记录，或把行程重新讲一遍。

1. 等回答完成，点击右上角的**交接对话**，选择另一个 AI 平台。
2. 选择继续对话、听取第二种意见、检查之前的回答、获取改进方案，或填写自定义要求。
3. 点击**开始交接**，原 AI 会在临时对话中整理前文。你可以实时查看摘要，完成后 QuickAskAI 会新建对话，自动把摘要和要求发给目标 AI。

| DeepSeek 整理前文 | 豆包接着回答 |
| :---: | :---: |
| ![DeepSeek 在交接弹窗中实时整理回家行程](docs/images/pass-zh.webp) | ![豆包根据交接摘要写给妈妈的家常话，可点击返回原对话](docs/images/home-zh.webp) |

生成摘要时可以取消交接。进入新对话后，展开**交接摘要**即可查看转交内容，点击**查看原对话**可以回到之前的聊天。

## Interactive Artifacts

这项实验功能默认关闭。在**设置 → 常规 → Interactive Artifacts** 中开启后，新建对话就可以使用。关闭时会停止正在运行的作品，历史对话里的作品也只显示代码。

问“为什么抛球的角度会影响落点？”，AI 可以用一段可操作的动画来解释。也可以在后续对话中直接说“加两个滑块，让我调角度和初速度”，或让它做一个能玩的小游戏。

作品直接嵌在回答中，高度随内容和可用空间调整。点击右上角的**沉浸式放大**，可以在当前窗口专心操作作品。按 **Esc** 或点击**退出沉浸模式**即可回到对话，作品不会重新加载。工具栏还支持查看源码、停止和重新运行。

## 问到春节，灯笼就亮了

问“明天回家会下雪吗？”，如果回答里预报有雪，窗口里也会飘起雪花。问起春节，灯笼和烟花会随回答渐渐出现。QuickAskAI 在本机结合提问与回答判断场景，点击左下角的**关闭动画**即可恢复原背景。

| 春节灯笼与烟花 | 冬夜飘雪 |
| :---: | :---: |
| ![询问春节日期后，聊天窗口自动亮起灯笼和烟花](docs/images/spring-zh.webp) | ![深色模式下，DeepSeek 回答有小雪时自动触发落雪动效](docs/images/snow-zh.webp) |

## 日常使用

- **图片问答**　直接粘贴截图或添加图片。支持 PNG、JPEG、WebP，每次最多 4 张，单张不超过 10 MiB。各平台另有上传限制。
- **边生成边读**　展开平台提供的思考过程，查看 Markdown 表格、代码高亮和数学公式。点击 DeepSeek 的引用编号，可在应用内预览来源网页。
- **保存有用的回答**　从本地历史记录继续聊天，复制单条回复，或将整段对话导出为 Markdown 或 PDF。
- **后台提醒**　提示音和通知可分别开关。Windows 支持自定义浮窗与托盘角标，macOS 支持 Dock 角标，Linux 支持桌面通知。
- **自定义外观与快捷键**　录入顺手的快捷键，选择静态壁纸、六款动态主题，或上传自己的图片。界面支持中、英、日、韩、俄、法、西班牙语。

| 粘贴截图提问 | 实时预览主题 |
| :---: | :---: |
| ![DeepSeek 根据车票截图推算到家时间](docs/images/trip-zh.webp) | ![外观设置中的动态极光主题和自定义图片入口](docs/images/aurora-zh.webp) |

## 下载与首次使用

打开[最新发布页](https://github.com/jeffy26/QuickAskAI/releases/latest)，根据系统选择对应后缀的文件。

| 系统 | 文件后缀 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `windows-x86_64-setup.exe` | 运行安装程序 |
| macOS Apple Silicon | `darwin-aarch64.dmg` | 打开磁盘映像，拖入“应用程序” |
| macOS Intel | `darwin-x86_64.dmg` | 打开磁盘映像，拖入“应用程序” |
| Linux x64 | `linux-x86_64.AppImage` | 赋予执行权限后运行 |

1. 安装 Chrome、Edge 或兼容的 Chromium 浏览器。
2. 打开 QuickAskAI，选择平台，直接输入问题并发送。如果尚未登录，浏览器会自动打开，登录成功后会自动发送刚才的问题和图片。也可以先点击右下角的**登录**。
3. 按 **Enter** 发送，**Shift + Enter** 换行，**Ctrl + N** 新建对话。在**设置 → 常规**里可以修改快捷键。

遇到网页被弹窗遮挡时，点击**打开网页处理**，在原浏览器中处理后回来点击**重新检查**。要升级应用，请打开**设置 → 更新 → 检查更新**。

## 隐私与平台说明

QuickAskAI 将聊天记录、草稿、附件副本和各平台独立的浏览器配置保存在本机。提问和附件会发送到你选择的平台。检查更新时会连接 GitHub。

仅在开启 Interactive Artifacts 后，QuickAskAI 才会在新对话的首条消息末尾附加交互作品的格式说明。本地只显示你输入的内容，平台官网可能显示完整消息。作品在沙箱 iframe 内运行单文件 HTML、CSS 和 JavaScript，请避免在生成的页面中输入敏感信息。

交接时，原平台会在临时对话中收到聊天文字。目标平台收到的是摘要和你的交接要求。图片文件和思考过程不会转发，但摘要可能包含先前对图片内容的文字描述。QuickAskAI 会尝试删除临时对话，清理失败时它可能保留在原平台官网的历史记录中。

QuickAskAI 是独立的第三方客户端。各平台的服务条款、收费和账号额度仍然适用，官网改版也可能影响功能。反馈问题前，请移除私密对话、Cookie 和令牌。

## 参与开发

技术栈包括 Tauri 2、Rust、React、TypeScript、SQLite 和 Playwright。准备好 Node.js 24、Rust stable 与 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/) 后运行以下命令。

```sh
git clone https://github.com/jeffy26/QuickAskAI.git
cd QuickAskAI
npm ci
npm run prepare:engine
npm run desktop
```

[使用与测试指南](docs/guide.zh-CN.md) · [GitHub Actions 构建](https://github.com/jeffy26/QuickAskAI/actions/workflows/release.yml)

## 许可证

项目代码采用 [MIT License](LICENSE)。[第三方品牌标识](src/assets/providers/README.md) 归各自权利人所有，随包依赖保留各自的许可证。
