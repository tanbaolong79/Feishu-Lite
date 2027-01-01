# Feishu-Lite 飞书精简版

把飞书网页版 messenger（`https://h0neu1oaum5.feishu.cn/next/messenger/`）封装成一个轻量的 Windows 桌面应用。只保留需要的侧栏入口，其余入口自动隐藏；自带消息提示音、托盘闪烁提醒、开机自启、全局快捷键等能力。

- 体积小（约 5 MB 的可执行文件 + 160 KB 的 `WebView2Loader.dll`），内存占用远低于 Electron
- 基于 [Tauri v2](https://tauri.app/)（Rust + 系统 WebView2），登录态与网页版完全一致，扫码一次长期保持

## 截图

![飞书精简版界面](https://raw.githubusercontent.com/tanbaolong79/Feishu-Lite/83c09feb57473349a1c918363710c85847dd02b7/assets/screenshot.png)

## 系统要求

- Windows 10 / 11（x64）
- 已安装 Microsoft Edge WebView2 运行时（Windows 11 自带；Windows 10 可通过 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) 安装）

## 使用

1. 把压缩包解压到任意固定目录（例如 `D:\Apps\feishu-lite\`），双击 `feishu-lite.exe`（`WebView2Loader.dll` 必须与 exe 同目录）。
2. 首次打开在页面里扫码登录飞书，登录态会长期保留。
3. 关闭窗口不会退出，而是最小化到系统托盘。

### 托盘（右下角图标）

- 左键单击：显示 / 隐藏窗口
- 右键菜单：
  - **显示 / 隐藏**：同左键
  - **侧栏设置…**：打开侧栏入口开关面板
  - **打开日志**：用系统默认程序打开诊断日志 `lite.log`
  - **测试提醒（声音 + 闪烁）**：手动验证提示音与托盘闪烁
  - **开机自启**：勾选即开启（首次运行默认开启，启动时静默到托盘）
  - **退出**：真正退出程序

### 全局快捷键

- `Ctrl + Alt + F`：呼出 / 隐藏窗口（固定快捷键）

## 侧栏精简

- 默认只显示：**消息、通讯录、任务**，其余入口（豆包工作、会议、日历、云文档、邮箱、工作台等）自动隐藏。
- **侧栏设置**面板会实时扫描当前页面侧栏，列出识别到的所有入口：
  - 勾选 = 显示，取消 = 隐藏，改动立即生效，无需重启；
  - 「恢复默认」= 只保留 消息 / 通讯录 / 任务；
  - 「清理缓存」= 删除纯缓存目录，不掉登录、不丢设置（详见下文「缓存位置」）；
  - 以后飞书新增的入口会出现在列表里，默认隐藏，勾选即可显示，**不用重新编译**。
- 设置保存在页面本地存储里，随应用用户数据目录走；登录态清除后会回到默认配置。

## 新消息提醒

- 当窗口隐藏 / 最小化 / 失焦时，收到新消息会：
  1. 播放两音提示音（由 Rust 用 `mciSendStringW` 通过系统默认媒体设备播放，首次生成 `%LOCALAPPDATA%\com.feishu.lite\ding.wav`，不依赖 WebView2 的网页音频）；
  2. 让托盘图标在正常图标与“右上角红点”图标之间每 500ms 交替闪烁。
- 窗口重新显示或聚焦后，闪烁停止；未读数减少也会停止闪烁。
- 未读数通过监听网页标题（`消息 - 飞书` / `消息 - 飞书 (N)`）获得，即使页面脚本被挂起也能触发。
- 启动后前 8 秒为静默期，避免页面加载过程中未读数跳变造成误报。

## 其他行为

- **外链**：页面内指向非飞书域名的链接（点击 / `window.open` / `target=_blank`）由 Rust 侧 `on_new_window` 判定后交给系统默认浏览器打开；飞书域名的新窗口请求放行给 WebView2 默认弹窗。不使用 `on_navigation`（WebView2 的 iframe 导航也会触发它，会误拦登录页第三方 iframe 导致页面一直转圈）。
- **单实例**：只允许运行一个实例，再次双击会聚焦已有窗口。
- **后台不节流**：WebView2 启动参数关闭了窗口遮挡检测与后台计时器节流，保证隐藏到托盘后消息仍能实时处理。

## 缓存位置

应用数据全部保存在系统用户目录，不在 exe 旁边：

| 路径 | 内容 |
|---|---|
| `%LOCALAPPDATA%\com.feishu.lite\EBWebView\` | WebView2 用户数据（登录 Cookie、网页缓存、IndexedDB、Service Worker 离线缓存等），占空间最大 |
| `%APPDATA%\com.feishu.lite\` | 应用自身配置：`.initialized` 标记、`lite.log` 日志、`clean_cache_pending` 清理标记 |

「侧栏设置 → 清理缓存」只删除纯缓存目录（`Default\Cache`、`Default\Code Cache`、`GPUCache`、`ShaderCache`、`DawnGraphiteCache`、`DawnWebGPUCache`、`GPUPersistentCache`，根目录与 `Default` 下都删），**不掉登录、不丢侧栏设置**；运行中被占用的部分会在下次启动、WebView 尚未创建时自动删完。

聊天记录存在飞书服务器，删除本地缓存不会丢失聊天记录，联网后即可重新加载。

## 诊断日志

`%APPDATA%\com.feishu.lite\lite.log`，记录应用启动、页面加载、网页标题变化、未读提醒、缓存清理、外链打开等信息，排查问题用。超过 512 KB 会自动清空。

## 重新编译（开发者）

需要 Rust（GNU 或 MSVC 工具链）+ 系统 WebView2 运行时。

**注意：GNU 工具链下的 `dlltool` 不支持含中文的路径**，编译需在纯英文路径下进行（例如把源码复制到 `C:\build\feishu-lite\` 再编译）：

```bash
cargo build --release
# 产物：target/release/feishu-lite.exe 和 target/release/WebView2Loader.dll（两者需放在一起分发）
```

### 项目结构

- `src/main.rs`：托盘、开机自启、全局快捷键、外链拦截、缓存清理、提示音与托盘闪烁、诊断日志
- `inject.js`：注入飞书页面的脚本（侧栏识别与隐藏、设置弹窗、外链点击拦截、未读角标读取）
- `capabilities/remote.json`：远程页面（飞书域）可调用的 IPC 命令白名单
- `tauri.conf.json`：应用配置
- `icons/`、`tools/make_icon.py`：图标与图标生成脚本（纯 Python，无第三方依赖）
