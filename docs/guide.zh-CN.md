# QuickAskAI 使用和开发指南

[返回中文首页](../README.zh-CN.md)

## 从源码运行

安装 Node.js 24、Rust stable 和 [Tauri 2 对应系统依赖](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC、Windows SDK 和 WebView2。macOS 需要 Xcode 命令行工具，Linux 需要 WebKitGTK 4.1 等开发库。请使用与目标平台架构一致的 Node.js 和 Rust。

```powershell
npm ci
npm run prepare:engine
npm run desktop
```

Rust 安装后，如果当前终端还找不到 Cargo，请重新打开终端，或将 `%USERPROFILE%\.cargo\bin` 加入当前进程的 PATH。

## 安装与数据保留

从 0.1.42 起，Windows 安装程序默认覆盖旧版。先从托盘退出旧版，再打开新安装包。首次安装可以展开“自定义安装”选择上级文件夹。缺少 WebView2 时会使用原生安装向导引导安装运行时。应用内更新保留原有的自动安装流程。

macOS 可以在 DMG 中打开 QuickAskAI，Linux 可以从下载目录运行 AppImage。安装页默认复制到当前用户的 Applications 文件夹，也可修改路径或选择“直接运行”。macOS 仍可手动拖入“应用程序”。手动拖放、外部文件管理器替换应用等系统操作不经过安装页。

应用管理的升级会在写入程序前对已有聊天数据库做快照，包含已提交的 WAL 数据。校验通过后替换应用数据目录旁的 `QuickAskAI-Backups/quickaskai.last-good.db`，只保留最近一次。Windows 默认路径是 `%LOCALAPPDATA%\QuickAskAI-Backups\quickaskai.last-good.db`。快照包含聊天内容及设置，妥善保护。附件文件和网页登录资料只保留在原位置，不包含在数据库备份中。

Windows 卸载默认保留应用数据。若主动勾选删除数据并再次确认，应用数据目录中的对话、附件和登录状态将被清除。独立备份不会一同删除，若要彻底清除记录还需处理备份。升级前已删除的记录无法靠此功能找回。

浏览器磁盘缓存和媒体缓存分别请求 64 MiB、16 MiB 预算。浏览器退出时每周至多清理一次专属配置中的 Cache、Code Cache、GPUCache。Cookie、站点存储、登录状态和浏览器组件不参与清理。浏览器资料目录的总大小仍可能超过缓存预算。

## 使用

- Windows 安装器按系统显示语言选择简体中文、繁体中文、英文、日文、韩文、俄文、法文或西班牙文，不匹配时使用英文。安装器语言不改变应用内已保存的语言。
- 没有本地偏好时，背景默认是静态的“跟随系统”。更新或重装后如果保留了应用数据，会沿用之前的选择。要恢复默认背景，请在“设置 → 外观 → 静态”中点击“跟随系统”，无需清除历史记录。
- 首次启动按系统界面语言选择中文或英文。在设置的“常规”中可以切换中文、英文、日文、韩文、俄文、法文和西班牙文。
- 设置改动即时生效并自动保存。在“外观”中可以跟随系统、选择浅色或深色、三张内置壁纸、六款日常动画，或选择一张本地 PNG、JPEG、WebP 图片作为背景。自定义壁纸仅存储在本机。
- 回复完成且主窗口处于后台时，默认播放提示音并发出回复提醒。在“提醒”中可分别关闭。Windows 使用右下角浮窗和托盘未读角标，点击通知打开对应对话，回到主窗口清除计数。macOS 使用 Dock 未读角标，Linux 需要 notify-send 和 paplay、pw-play 或 aplay。

- macOS 默认 **Control+Option+Space**，Windows 和 Linux 默认 **Ctrl+Alt+Space**。在 Mac 上，窗口隐藏、最小化或位于后台时按快捷键即可唤起，窗口在前台时再按一次会保存草稿并收起。也可以从托盘打开应用。
- 首次启动默认使用 DeepSeek，后续启动沿用上次手动选择的平台。在供应商菜单选择“千问”“DeepSeek”或“豆包”。需要登录时，点击右下角的“登录”，在独立浏览器窗口完成官网账号登录。登录成功后，右下角显示“已登录”。
- 输入文字，Enter 发送，Shift+Enter 换行。三个供应商均提供图片粘贴/选择和纯图片提问入口，最多 4 张 PNG/JPEG/WebP，单张不超过 10 MiB；官网账号/模式的图片限制仍然适用。千问和豆包会等待上传完成后再提交，上传失败时保留文字和图片供重试。
- 新对话自动展开最近对话；进入历史或发送后收起。点击“最近对话”可手动展开，通过鼠标点击进入历史；手动展开的列表发送后自动收起。Ctrl+N 新建，Esc 收起。
- 默认开启深度思考，默认只展开最新回复的思考内容，发送下一条消息时先收起上一轮思考，仍可手动展开旧内容。设置中的快捷键字段点击后，直接按组合键即可录入。
- 天气和节日场景由本地规则识别。用中文或英文询问天气，正文给出天气现象时会出现对应的全窗动效。圣诞节、元旦和春节也有专属场景。动效渐入后在当前对话中持续播放，点击左下角“关闭动画”可恢复原背景。窗口收起时暂停，切换对话时清除。系统开启减少动态效果时，动画减速并关闭闪电强光。
- 用户消息靠右、模型回复靠左；鼠标悬停消息可查看 24 小时时间并复制内容。旧消息未记录时间时显示 `--:--`，纯图片消息可以复制图片。
- DeepSeek 回复中的引用会根据官网的来源数据解析为带标题的编号链接。点击在 QuickAskAI 的引用窗口中打开网页，右上角关闭。复制和导出会保留链接。旧回复在官网历史同步返回来源数据后可以更新引用。
- 豆包的深度思考开关对应官网“专家 / 快速”模式，支持独立登录、流式回复/思考、停止生成和原会话续聊；首次接入仅做本地回放验证，实际账号登录和发送需手动验证。
- 豆包登录会显示独立浏览器窗口，已有登录弹框直接复用，可扫码或切换账号；确认登录后自动转入后台，无需清理登录缓存。
- 隐藏不足 3 小时恢复现场，超过则进入新对话入口；设置中可修改。
- 对话顶部提供 Markdown/PDF 导出。默认不包含思考过程；Markdown 附件与文档保存在相邻资源目录中。
- 点击窗口外保持显示；按 **Esc** 或顶部右上角 **X** 收起到托盘，生成继续进行。新对话和瀑布流状态都在窗口顶部提供 X，可拖动顶部的标题、图标或空白区域移动窗口；操作按钮不触发拖动。完全退出请使用托盘菜单。
- 首次提问时按需连接后台浏览器，连接完成后恢复弹框焦点；过程中主动收起后不会自动重新打开。

支持 DeepSeek、千问与豆包，每家使用独立登录资料和连接状态，只列出 QuickAskAI 创建的聊天。切换供应商会保存草稿并进入新对话；选择历史会自动切回对应供应商。官网会话 ID 保留在本地，续聊只提交新增消息。账号权限、额度和可用功能仍由供应商决定。

## 构建与验证

```powershell
npm test
npm run build
npm run package
npm run test:regressions   # 本地模拟桌面 IPC，验证布局、快捷键录入和流式滚动，不访问官网
node scripts/test-message-interactions.mjs # 无窗口验证消息布局、时间/复制、引用链接和思考折叠，剪贴板调用为模拟
node scripts/test-qianwen-images.mjs # 无窗口本地图片回放，不访问供应商
node scripts/test-doubao.mjs # 无窗口本地豆包适配回放，不访问供应商
node scripts/test-send-button.mjs # 无窗口验证控件状态、遮挡和无动画帧时的发送保护
node scripts/test-provider-modes.mjs # 无窗口验证豆包/千问模式切换及禁用选项，不访问供应商
node scripts/test-rich-composer.mjs # 无窗口验证富文本占位、纯图片和附件保留，不访问供应商
node scripts/test-upload-latency.mjs # 无窗口验证后台上传菜单无动画帧时不卡住、完成检查无重复等待
node scripts/test-loading-animation.mjs # 无窗口逐帧验证等待动效、固定占位和减少动态效果模式
node scripts/test-doubao-login.mjs # 无窗口本地登录弹框/窗口保留回归，不访问供应商
```

Windows 安装包输出到 `src-tauri/target/release/bundle/nsis/`。包含 Node 辅助运行时和 Playwright 控制库，不包含 Chrome/Chromium。缺少 WebView2 的系统会由 Tauri 安装器处理 WebView2 运行环境；它与网页自动化使用的 Chrome/Edge 是两个不同组件。

可选诊断：

```powershell
npm run probe             # 本地静态页面验证系统浏览器和 CDP，不访问供应商
cargo build --manifest-path src-tauri/Cargo.toml # 构建供本地窗口测试使用的原生辅助入口
node scripts/test-browser-local.mjs # 验证 Windows 普通浏览器后台隐藏及资料持久化
node scripts/test-browser-login.mjs # 本地验证启动器退出、登录地址和遗留窗口复用
node scripts/test-qianwen-replay.mjs # 本地回放千问响应，验证完整适配器/CDP链路
node scripts/test-qianwen-switch.mjs # 本地验证新建/历史切换续聊及输入框重置
npm run dev               # 浏览器中的离线 UI 预览
npm run test:ui           # 自动启动预览服务，验证离线交互和长列表

```

DeepSeek 在线诊断脚本默认停用，须主动设置 `QUICKASK_ALLOW_DEEPSEEK_LIVE=1` 才能运行。千问原生验收脚本同样要求显式设置 `QUICKASK_ALLOW_QIANWEN_LIVE=1`，且通过提交标记防止重复发送；不属于默认测试。浏览器预览清楚标注为离线，不会生成模拟 AI 答案。

## 数据与兼容性

Windows 数据默认位于 `%LOCALAPPDATA%\ai.quickask.desktop\`，包括 SQLite 数据库、附件和各供应商的浏览器登录资料。Edge 继续使用原有的 `browser-profile`，Chrome 使用独立的 `browser-profile-chrome`，切换到 Chrome 后可能需要重新登录。不要将这些资料加入仓库或分享。账号凭证不会传给前端。PDF 在本机导出，聊天仍会发送给所选供应商官网。

启动时会校验本地 SQLite 数据库；发现损坏时先将主文件及 WAL 等文件备份到数据目录的 `recovery/<id>/original`，再恢复可读对话。界面会提示恢复条数和备份位置；无法读取的历史仍保留在原文件备份中。`quickaskai.last-good.db` 是包含已提交 WAL 数据的最近有效快照。启动异常记录在 `startup.log`；无法完成初始化时会显示错误提示。

网页适配不是官方 API，官网修改 DOM、协议或验证流程可能需要更新适配器。浏览器网络响应读取失败时，会核对官网本轮问题并同步已完成的回复；无法核对会话、问题或完成状态时，保留本地内容并报告错误，不自动重发。Windows 使用普通浏览器进程与本机 CDP 连接，后台窗口通过系统接口隐藏；登录后继续复用同一进程。没有注入 UA、设备信息或指纹覆盖脚本，也不代表无法被网站识别。macOS 和 Linux 的真实账号登录与后台行为还需要实机验收。

检测到禁言、访问限制或 HTTP 401/403/429 后，应用持久化暂停状态、取消该供应商的排队消息，不自动重发。先在官网确认恢复，再点击右下角的“重新检查”。已知账号限制期间请暂停该供应商。

## 实现参考与依赖

技术路径参考 DeepSeekWeb2API 的项目说明以及 Playwright/CDP 文档；未直接复制未明确授权的项目源码。界面主要使用 Radix、CSS 过渡动画、React Virtuoso，Markdown/公式使用 React Markdown、KaTeX，数据库使用 SQLite。打包保留所分发依赖的许可证文件。
