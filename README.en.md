# QuickAskAI — a hotkey AI assistant for your desktop

[简体中文](README.md) · [Downloads](https://github.com/jeffy26/QuickAskAI/releases/latest) · [Report an issue](https://github.com/jeffy26/QuickAskAI/issues) · [MIT](LICENSE)

Press **Ctrl + Alt + Space** from any app. Ask DeepSeek, Qwen or Doubao a question, paste a screenshot, then press **Esc** to get back to work. QuickAskAI can notify you when the reply is ready.

![QuickAskAI chat with a mountain wallpaper and a sample photography question](docs/images/chat.png)

*Screenshots show the Chinese interface with offline sample data. English is available in Settings.*

## Install

Download your platform's installer from [GitHub Releases](https://github.com/jeffy26/QuickAskAI/releases).

| Platform | File suffix |
| --- | --- |
| Windows x64 | `windows-x86_64-setup.exe` |
| macOS on Apple Silicon | `darwin-aarch64.dmg` |
| macOS on Intel | `darwin-x86_64.dmg` |
| Linux x64 | `linux-x86_64.AppImage` |

Windows is the primary development platform. macOS and Linux builds are experimental. Move the Mac app to Applications or make the Linux AppImage executable. Updates carry a Tauri signature. The app does not yet have a Windows publisher certificate or Apple notarization, so your OS may warn or block launch.

Starting with 0.1.42, Windows setup upgrades in place. On macOS, open the app inside the disk image for guided setup or drag it to Applications. On Linux, run the downloaded AppImage to install or run directly. Guided upgrades keep user data and back up the database separately. Attachments and browser profiles stay in their original location and are not part of this backup.

1. Install Chrome, Edge or a compatible Chromium browser. The package includes the Node.js helper.
2. Select a provider and sign in through the bottom right corner. Each service has a separate browser profile. No API key is required.
3. Press **Enter** to send, **Shift + Enter** for a new line, or **Ctrl + N** for a new chat. Hide the panel with the global shortcut. Quit from the tray.

## What you can do

- Follow streaming answers and provider-supplied reasoning, with Markdown tables, code highlighting, math and DeepSeek citation previews.
- Paste up to four PNG, JPEG or WebP images, up to 10 MiB each, subject to the provider’s limits.
- Resume a conversation from local history. Copy individual replies or export a chat as Markdown or PDF.
- Control the completion sound and notifications separately. Windows has custom popups and a tray badge. macOS uses a Dock badge.
- Choose a wallpaper, six animated backgrounds or your own image. Switch between Chinese, English, Japanese, Korean, Russian, French and Spanish.

![Appearance settings with custom wallpaper and six animated backgrounds](docs/images/themes.png)

## Privacy and updates

QuickAskAI is an independent client that interacts with provider websites through a local browser. Prompts and attachments go to your selected provider. Local history, attachment copies and browser sessions stay on your computer. Website changes may break integrations. Respect each service's terms and account limits. Remove private chats, cookies and tokens from bug reports.

Use **Settings → Updates → Check for updates** to query GitHub Releases. Choose **Install and restart** to apply a verified update. For a private repository, sign in to GitHub CLI with an authorized account and use **Check private releases via GitHub CLI**.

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
