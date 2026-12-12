# Codex Anywhere

[English](README.md) · 简体中文 · [快速上手](#快速上手) · [部署指南](docs/deployment.zh-CN.md) · [全部文档](docs/README.zh-CN.md) · [v0.4.5](docs/release-0.4.5.zh-CN.md)

**用手机浏览器继续电脑或服务器上的 Codex 会话。**

Codex Anywhere 是一款供个人使用的自托管网页应用。Codex 和项目文件留在你的 Windows 电脑或 Linux 服务器上，手机无需安装 App。

![手机上的会话列表、实时进度和文件预览](docs/assets/readme-hero.png)

- **实时查看进度**，随时在原会话里补充指令。
- **一次发送多张截图**，每条消息最多 8 张。其他文件可单独上传，最大 100 MiB。
- **查看代码改动**，预览 Markdown、HTML 和图片，下载生成的文件。

## 在哪台设备上运行 Codex？

给每台运行 Codex 的设备安装一个连接器，就能在侧栏切换设备。每台设备保留自己的会话和文件。

| 使用场景 | 运行方式 |
| --- | --- |
| 继续已有的桌面会话 | 在 **Windows 电脑**上登录并运行 Codex Desktop，保持联网，避免休眠。 |
| 笔记本关机后继续运行任务 | 在 **Linux 服务器**上登录 Codex CLI 并启动任务。不同会话可以并行运行。 |

Desktop 会话支持的远程操作取决于桌面端版本。如果网页上无法审批、停止任务或修改权限，请在电脑端操作。

## 快速上手

[转发服务](docs/assets/how-it-works.svg)提供网页，连接手机与运行 Codex 的设备。它可以与 Linux 连接器共用一台服务器。个人电脑主动发起连接，无需公网 IP，也无需开放入站端口。

想让 Codex 帮你安装，可以直接复制[部署提示词](docs/deployment.zh-CN.md#最省事的方式把部署交给-codex)。也可以按以下步骤手动部署。

1. 在 Linux 服务器上安装 Git、Docker Engine 和 Docker Compose v2，然后**启动转发服务**。

   ```bash
   git clone https://github.com/gaotong132/codex-anywhere.git
   cd codex-anywhere
   ./scripts/relay.sh setup
   ```

   保留默认监听地址 `127.0.0.1:3300`，避免将端口直接暴露到公网。通过 HTTPS/WSS 反向代理、私有 VPN 或安全隧道[配置访问入口](docs/deployment.zh-CN.md#1-启动转发服务)。

2. 在运行 Codex 的设备上安装 Node.js 22.12+，按 [Windows](docs/deployment.zh-CN.md#2a-安装-windowsdesktop-连接器) 或 [Linux](docs/deployment.zh-CN.md#2b-安装-724-linuxecs-连接器) 指南**安装连接器**。连接器和转发服务应使用同一 Git 提交。

3. 回到转发服务器，为每个新连接器运行一次 `approve`，再用 `pair` **生成配对链接**。将示例网址换成手机实际访问的地址。

   ```bash
   ./scripts/relay.sh approve
   ./scripts/relay.sh pair https://codex.example.com
   ```

   链接 **10 分钟内有效，仅可使用一次**。用手机打开链接或扫描二维码，点击「配对」，然后选择设备，打开已有会话或新建任务。

## 安全与支持

浏览器和连接器之间的消息与文件经过端到端加密。转发服务提供网页、管理设备信任，也能看到连接元数据。

配对后的浏览器可以查看会话，也能预览项目目录外的部分文件。只配对你信任的浏览器，发现安全问题请按[安全策略](docs/SECURITY.zh-CN.md)私下报告。

[常见问题](docs/deployment.zh-CN.md#排查问题) · [更新日志](CHANGELOG.zh-CN.md) · [参与贡献](docs/CONTRIBUTING.zh-CN.md) · [社区讨论](https://github.com/gaotong132/codex-anywhere/discussions) · [提交问题](https://github.com/gaotong132/codex-anywhere/issues)

本项目由社区独立维护，与 OpenAI 无隶属关系。采用 [MIT 许可证](LICENSE)。
