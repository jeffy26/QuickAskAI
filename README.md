# QuickAskAI — a hotkey AI assistant for your desktop

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/jeffy26/QuickAskAI/releases/latest) · [Report an issue](https://github.com/jeffy26/QuickAskAI/issues) · [MIT](LICENSE)

Press **Control + Option + Space** on macOS or **Ctrl + Alt + Space** on Windows and Linux. Ask DeepSeek, Qwen or Doubao a question, paste a screenshot, then press **Esc** to get back to work. QuickAskAI can notify you when the reply is ready.

![QuickAskAI chat with a mountain wallpaper and a sample photo caption request](docs/images/chat-en.png)

### 16-second product demo

https://github.com/user-attachments/assets/6a12b07b-d153-4a18-9d2e-3ef974202604

[Download the English demo (WebM)](https://github.com/jeffy26/QuickAskAI/releases/download/v0.1.44/quickaskai-demo-en.webm)

## Install

Download your platform's installer from [GitHub Releases](https://github.com/jeffy26/QuickAskAI/releases).

| Platform | File suffix |
| --- | --- |
| Windows x64 | `windows-x86_64-setup.exe` |
| macOS on Apple Silicon | `darwin-aarch64.dmg` |
| macOS on Intel | `darwin-x86_64.dmg` |
| Linux x64 | `linux-x86_64.AppImage` |

1. Install Chrome, Edge or a compatible Chromium browser.
2. Select a provider and sign in through the bottom right corner. Each service has a separate browser profile. No API key is required.
3. Press **Enter** to send, **Shift + Enter** for a new line, or **Ctrl + N** for a new chat. Hide the panel with the global shortcut. Quit from the tray.

## What you can do

- Follow streaming answers and provider-supplied reasoning, with Markdown tables, code highlighting, math and DeepSeek citation previews.
- Paste up to four PNG, JPEG or WebP images, up to 10 MiB each, subject to the provider’s limits.
- Resume a conversation from local history. Copy individual replies or export a chat as Markdown or PDF.
- Control the completion sound and notifications separately. Windows has custom popups and a tray badge. macOS uses a Dock badge.
- Choose a wallpaper, six animated backgrounds or your own image. Switch between Chinese, English, Japanese, Korean, Russian, French and Spanish.

![Appearance settings with custom wallpaper and six animated backgrounds](docs/images/themes-en.png)

## Privacy and updates

QuickAskAI is an independent client that interacts with provider websites through a local browser. Prompts and attachments go to your selected provider. Local history, attachment copies and browser sessions stay on your computer. Website changes may break integrations. Respect each service's terms and account limits. Remove private chats, cookies and tokens from bug reports.

Open **Settings → Updates → Check for updates**. When an update is available, select **Install and restart**.

## Build from source

Install Node.js 24, stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/jeffy26/QuickAskAI.git
cd QuickAskAI
npm ci
npm run prepare:engine
npm run desktop
```

Run `npm test` for local unit tests and `npm run package` for a native build. See the [release workflow](.github/workflows/release.yml) and [developer guide in Chinese](docs/guide.zh-CN.md).

## License

[MIT](LICENSE). [Provider trademarks](src/assets/providers/README.md) belong to their respective owners. Bundled dependencies retain their own licenses.
