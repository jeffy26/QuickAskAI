<p align="center"><img src="src-tauri/icons/icon.png" width="72" alt="QuickAskAI"></p>

# QuickAskAI · 快捷键唤起的桌面 AI 助手

[English](README.en.md) · [下载安装](https://github.com/jeffy26/QuickAskAI/releases/latest) · [使用指南](docs/guide.zh-CN.md) · [反馈问题](https://github.com/jeffy26/QuickAskAI/issues) · [MIT](LICENSE)

在编辑器里读代码、在文档里写方案，或刚截了一张图？按 **Ctrl + Alt + Space** 呼出 QuickAskAI，选择 **DeepSeek、千问（Qwen）或豆包（Doubao）**，直接提问或粘贴图片。按 Esc 回到手头的工作，回答完成时再点通知回来。

QuickAskAI is a hotkey-driven desktop AI assistant for Windows, macOS and Linux. Chat with DeepSeek, Qwen and Doubao using your web accounts, with streaming replies, image input and local history. No API key required.

![QuickAskAI 桌面聊天窗口，使用青山壁纸展示 DeepSeek 图文排版示例](docs/images/chat.png)

*界面截图使用离线示例数据。实际回复和可用功能取决于所选平台与账号。*

## 下载与首次使用

从 [GitHub Releases](https://github.com/jeffy26/QuickAskAI/releases) 选择系统对应的安装文件。首次安装无需下载签名文件或更新清单。

| 系统 | 选择文件 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `windows-x86_64-setup.exe` | 运行安装程序 |
| macOS · Apple Silicon | `darwin-aarch64.dmg` | 打开映像中的应用或拖入“应用程序” |
| macOS · Intel | `darwin-x86_64.dmg` | 打开映像中的应用或拖入“应用程序” |
| Linux x64 | `linux-x86_64.AppImage` | 赋予可执行权限后运行 |

从 0.1.42 起，Windows 手动升级默认覆盖安装。macOS 从磁盘映像启动、Linux 从下载目录启动 AppImage，可选择安装或直接运行。详情见[安装与数据保留](docs/guide.zh-CN.md#安装与数据保留)。

1. 安装 Chrome、Edge 或受支持的 Chromium 浏览器。安装包已包含 Node.js 辅助进程，无需单独安装开发环境。
2. 打开 QuickAskAI，选择平台，点击右下角的“登录”。在独立浏览器窗口完成该平台的网页登录。
3. 输入问题，按 **Enter** 发送，**Shift + Enter** 换行，**Ctrl + N** 新建对话。再次按唤起快捷键或按 **Esc** 隐藏窗口。完全退出请用托盘菜单。

Windows 是主要开发平台。macOS 与 Linux 的登录、托盘和全局快捷键仍需更多实机验证。发布包使用 Tauri 更新签名，目前没有 Windows 发布者证书或 Apple 开发者公证，首次打开时系统可能提示或阻止运行。

## 可以做什么

- **随时接着聊**　各平台独立登录，草稿和历史保存在本机。点击最近对话可回到原会话，切换平台时保留输入。
- **粘贴截图提问**　支持 PNG、JPEG、WebP，最多 4 张，单张不超过 10 MiB。可以只发图片。
- **边生成边读**　流式显示正文与平台提供的思考内容。支持 Markdown、代码高亮、数学公式和 DeepSeek 引用网页预览。
- **保存有用的回答**　悬停复制单条消息，或将整个对话导出为 Markdown 或 PDF。默认不导出思考内容。
- **后台提醒**　提示音和通知可独立开关。Windows 支持自定义浮窗与托盘未读角标，macOS 支持 Dock 角标。

## 让窗口适合你的桌面

跟随系统明暗模式，选择一张内置壁纸、六款动态背景或自己的图片。天气和节日动效由本地规则触发，随时可以关闭。界面支持简体中文、英语、日语、韩语、俄语、法语和西班牙语。

![QuickAskAI 外观设置，浅色深色模式、自定义图片和六款动态主题](docs/images/themes.png)

## 更新

打开 **设置 → 更新 → 检查更新**。有新版本时点击 **安装并重启**。安装前会验证软件包签名与版本，正在生成的对话会阻止安装。仓库为私有时，请先通过 GitHub CLI 登录有访问权限的账号，再选择 **通过 GitHub CLI 检查私有版本**。详见[发布与签名](docs/release.md)。

## 数据与平台边界

QuickAskAI 是独立的第三方客户端，使用本机浏览器与提供商网站交互，无需配置 API Key。**问题和附件会发给你选中的平台**，历史记录、附件副本和独立浏览器登录资料保存在本机。检查更新时会连接 GitHub。请遵守各平台条款与账号限制，网页改版可能影响部分功能。

提交反馈时，请提供系统、应用版本、平台和复现步骤。请先移除账号信息、私密对话、Cookie 和令牌，不要上传数据库或浏览器资料目录。

## 参与开发

技术栈包括 Tauri 2、Rust、React、TypeScript、SQLite 和 Playwright。准备好 Node.js 24、Rust stable 与 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/) 后运行以下命令。

```sh
git clone https://github.com/jeffy26/QuickAskAI.git
cd QuickAskAI
npm ci
npm run prepare:engine
npm run desktop
```

[使用与测试指南](docs/guide.zh-CN.md) · [GitHub Actions 构建](https://github.com/jeffy26/QuickAskAI/actions/workflows/release.yml) · [实现说明](IMPLEMENTATION.md)

## 许可证

项目代码采用 [MIT License](LICENSE)。[第三方品牌标识](src/assets/providers/README.md) 归各自权利人所有，随包依赖保留各自的许可证。
