<p align="center"><img src="src-tauri/icons/icon.png" width="76" alt=""></p>
<h1 align="center">QuickAskAI</h1>
<p align="center"><strong>Think it. Ask it.</strong></p>

<p align="center">
  <a href="https://github.com/jeffy26/QuickAskAI/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/jeffy26/QuickAskAI?style=flat-square"></a>
  <a href="https://github.com/jeffy26/QuickAskAI/releases"><img alt="Total release downloads" src="https://img.shields.io/github/downloads/jeffy26/QuickAskAI/total?style=flat-square"></a>
  <a href="https://github.com/jeffy26/QuickAskAI/actions/workflows/release.yml"><img alt="Desktop build status" src="https://img.shields.io/github/actions/workflow/status/jeffy26/QuickAskAI/release.yml?style=flat-square&amp;label=build"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/jeffy26/QuickAskAI?style=flat-square"></a>
</p>
<p align="center">
  <a href="https://github.com/jeffy26/QuickAskAI/releases/latest"><strong>Download for Windows, macOS or Linux</strong></a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://github.com/jeffy26/QuickAskAI/issues">Report an issue</a>
</p>

QuickAskAI is a free, open-source desktop AI assistant for **DeepSeek, Qwen and Doubao**. Use your existing web accounts. **No API key required.**

Press **Ctrl + Alt + Space** on Windows and Linux or **Control + Option + Space** on macOS. Paste a screenshot, ask a question, then press **Esc** to get back to work. QuickAskAI can let you know when the reply is ready.

### Watch the 50-second demo

https://github.com/user-attachments/assets/b2cfd931-02ac-4148-9eb7-273c8eb19c16

## Hand a conversation to another AI

Ask DeepSeek if your train gets you home in time for dinner. Then ask Doubao to turn the answer into a text to your family. You can switch assistants without copying the thread or explaining the trip twice.

1. After a reply finishes, click **Hand off conversation** at the top right and choose another provider.
2. Continue the conversation, get a second opinion, check previous answers, ask for improvements or write custom instructions.
3. Click **Start handoff**. The original AI streams a summary. Once it finishes, QuickAskAI automatically sends the summary and your instructions in a new chat with the selected AI.

| DeepSeek summarizes the conversation | Doubao picks up the thread |
| :---: | :---: |
| ![DeepSeek preparing a text summary of the train journey](docs/images/pass-en.webp) | ![Doubao drafting a message to Mom with a link back to the original conversation](docs/images/home-en.webp) |

You can cancel while the summary is being written. In the new chat, expand **Summary** to read what was shared or click **View original** to go back.

## Interactive Artifacts

This experiment is off by default. Enable **Settings → General → Interactive Artifacts** and start a new chat. Turning it off stops running artifacts and shows their source as code, including in previous chats.

Ask “How does the launch angle affect a ball’s trajectory?” The AI can illustrate the answer with a live simulation. At any point in that chat, you can ask for a slider, a calculator or a playable game.

Interactive pages run inside the reply and adjust to the available space. Click **Expand in this window** to focus on the artifact. Press **Esc** or click **Back to chat** to return without reloading it. You can also inspect its source, stop it or restart it.

## A window that changes with the conversation

Ask “Will it snow tomorrow?” and a forecast of snow brings falling flakes to the window. Ask about Lunar New Year and watch the lanterns light up. QuickAskAI checks both the question and the reply using local rules. Click **Stop animation** to return to your usual background.

| Lunar New Year | Snow forecast |
| :---: | :---: |
| ![Lunar New Year answer with red lanterns and fireworks](docs/images/spring-en.webp) | ![Snow falling over a DeepSeek weather reply in dark mode](docs/images/snow-en.webp) |

## Everyday features

- **Ask about images.** Paste or attach up to four PNG, JPEG or WebP files, up to 10 MiB each. Provider limits also apply.
- **Read as the answer arrives.** Follow streaming replies, expand available reasoning and preview DeepSeek sources. Markdown, code highlighting and math are supported.
- **Keep useful answers.** Resume local chats, copy a reply or export a conversation as Markdown or PDF.
- **Work in the background.** Set the chime and notifications independently. Windows offers a pop-up and tray badge, macOS a Dock badge and Linux a desktop notification.
- **Make it yours.** Record your own hotkeys, choose a wallpaper or one of six animated themes, or upload your own background. The interface supports English, Chinese, Japanese, Korean, Russian, French and Spanish.

| Image Q&A | Appearance settings |
| :---: | :---: |
| ![DeepSeek calculating arrival time from a pasted train ticket](docs/images/trip-en.webp) | ![Live theme preview and custom wallpaper upload](docs/images/aurora-en.webp) |

## Install and sign in

Open the [latest release](https://github.com/jeffy26/QuickAskAI/releases/latest) and choose the file ending in the suffix for your platform.

| Platform | File suffix |
| --- | --- |
| Windows x64 | `windows-x86_64-setup.exe` |
| macOS on Apple Silicon | `darwin-aarch64.dmg` |
| macOS on Intel | `darwin-x86_64.dmg` |
| Linux x64 | `linux-x86_64.AppImage` |

1. Install Chrome, Edge or a compatible Chromium browser.
2. Choose a provider and send your question. If you need to sign in, QuickAskAI opens your browser and sends your question and images automatically once you sign in. You can also use **Sign in** at the bottom right.
3. Press **Enter** to send, **Shift + Enter** for a new line or **Ctrl + N** for a new chat. Customize shortcuts in **Settings → General**.

If the website is blocked by a dialog, use **Open website** to resolve it in the same browser session, then **Check again**. To update the app, open **Settings → Updates → Check for updates**.

## Privacy and provider limits

QuickAskAI stores chat history, drafts, attachment copies and separate browser profiles on your device. Prompts and attachments go to the provider you select. Update checks contact GitHub.

With Interactive Artifacts enabled, QuickAskAI appends a formatting instruction to the first message of each new chat. Your local message shows what you typed. The provider’s website may show the full message. Interactive Artifacts run self-contained HTML, CSS and JavaScript in a sandboxed iframe. Avoid entering sensitive information in generated content.

During a handoff, the original provider receives the conversation text in a temporary chat. The next provider receives the summary and your instructions. Images and reasoning are excluded, but the summary may describe information from an image. QuickAskAI tries to remove the temporary chat. If cleanup fails, it may remain in the original provider’s history.

QuickAskAI is an independent client. Each service’s terms, fees and account limits apply. Website changes can affect integrations. Remove private chats, cookies and tokens from bug reports.

## Build from source

QuickAskAI uses Tauri 2, Rust, React, TypeScript, SQLite and Playwright. Install Node.js 24, stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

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
