# TinyPNG（`tinypng`）

在 Jarvis「文件」里用 [TinyPNG](https://tinypng.com) 压缩图片。长按选中的 PNG、JPEG、WebP 或 AVIF，转盘上多一片「TinyPNG」，点了就把这几张图一张一张交给 TinyPNG 压缩：
格式不变、体积变小，压好的叫「原名 + 后缀」（`photo.png` → `photo-tiny.png`），放回当前文件夹并选中；原图一个字节都不动，⌘Z 把产物移到废纸篓。

## Overview

- **入驻哪里**：只入驻服务域，实现 Jarvis 的 `files.actions` 扩展点。没有工具箱页、没有窗口；它体现在「文件」里——长按转盘上的「TinyPNG」一片、
  右键菜单与「更多」里的「TinyPNG」。设置 › 文件 ·「文件动作」里有它这一块：它报的动作、两项偏好（API key、产物后缀）、授权。
- **要哪些授权、为什么**：只有 `network.https`（高档）——「把你选中的图片传给 TinyPNG 压缩，再把压好的取回来」。第一次点「TinyPNG」时 Jarvis 问一次。
  不跑任何外部程序、不读你没选中的文件、不投 Inbox、不弹横幅。
- **会访问什么**：只有 `api.tinify.com`（manifest `network.hosts` 只写它，Jarvis 在请求发出之前硬拦别的主机）。**你选中的图片会原样上传到 TinyPNG 的服务器**，
  压好的那一份从同一个主机取回来；TinyPNG 怎么保管上传的图，以它自己的条款为准。请求里带着你的 API key（HTTP Basic，用户名固定 `api`）。

## Concepts

一张图两步（[TinyPNG API](https://tinypng.com/developers/reference)）：

| 步 | 请求 | 怎么做到的 |
| --- | --- | --- |
| 1 传上去 | `POST https://api.tinify.com/shrink`，请求体是那张图 | `net.fetch` 的 `bodyFile`（SDK 2.15）：Jarvis 把你选中的那个文件的字节从磁盘传上去，扩展只拿到一个只在这一次有效的句柄，看不到路径 |
| 2 取回来 | `GET` 回复里给的 `output.url`（同样带认证） | `net.fetch` 的 `saveTo`（SDK 2.15）：只有 2xx 的响应直接写进 Jarvis 给的暂存目录，扩展交回产物名，Jarvis 把它移进当前文件夹 |

- **一张一张来**：TinyPNG 按张计额度；并发 1，取消（队列上的 ✕）停在下一步之前——已经在路上的那一次等它回来，之后的不再传。
- **压不动的不交产物**：TinyPNG 压完不比原图小（已经压过一遍的图常这样）时那张跳过，汇总里写「已经压不动了」。这一张照样计入 TinyPNG 的月额度。
- **进度**：每一张传上去报一半、取回来报满；队列上写「第 2 / 5 张：photo.png」，条目上画它自己的那一份。
- **汇总**：「3 张，省下 62%；本月已用 15 张」（按字节总数算；「本月已用」是 TinyPNG 回复头里的 `Compression-Count`），后面跟上压不动的、没压成的。
- **出错**：一张没压成不挡后面的；「API key 不对」（401）、「这个 key 本月的额度用完了」（429）、没授权联网时后面每一张都会一样，整批停在那一张，已经压好的照常交。
  一张都没压成时 Jarvis 把原因写给你（每张一行，至多三行）；其余错误写 TinyPNG 回复里的那一句（「TinyPNG 不收这种文件」是 415）。

## Usage

1. 在 [tinypng.com/developers](https://tinypng.com/developers) 用邮箱申请一个 API key（免费，每月前 500 张不要钱）。
2. 扩展商店 → 安装「TinyPNG」。
3. 设置 › 文件 ·「文件动作」· TinyPNG：把 key 填进「API key」（回车保存；存钥匙串，设置页不回显、不进日志）。
   「产物后缀」默认 `-tiny`，想要别的就改（至多 32 字；`/` 与 `:` 会被去掉）。
4. 「文件」里选中一张或几张图（至多 200 张）→ 长按 → 转盘上的「TinyPNG」。第一次会问一次联网授权。

## Gotchas · 已知边界

- **一张一张传**：几十张图要等几十个来回；TinyPNG 那边一张通常一两秒，大图更久（单张上传、下载各 ≤ 256 MiB，30 秒没有响应算超时）。
- **格式不变**：PNG 还是 PNG、JPEG 还是 JPEG。TinyPNG 的格式转换（转 WebP / AVIF）与缩放这一版没做。
- **不覆盖原图**：产物一律是新文件；产物与已有文件同名时 Jarvis 改成「名字 2」。要替换原图，删掉原图、把产物改回原名。
- **后缀清不空**：Jarvis 的文字偏好留空 = 恢复默认，所以「产物后缀」清空会变回 `-tiny`，产物不会与原图同名（扩展本身认空后缀，宿主那一侧放开之后就能用）。
- **免费额度**：每个 key 每月 500 张，超过之后 TinyPNG 回 429，扩展停在那一张；要更多去 TinyPNG 的账户页升级。压不动、没压成的也可能计数。
- **只认四种格式**：`png`、`jpg` / `jpeg`、`webp`、`avif`（TinyPNG 收的那几种）；扩展名对、内容不是的图，TinyPNG 回「不收这种文件」。
- **汇总那一句只在一个产物都没有时由 Jarvis 写出来**（「已经压不动了」或出错的原因）；有产物时 Jarvis 直接选中它们，那一句目前不显示。
- **`minimumJarvisVersion` 暂写 3.3.4 供本机走查**：`net.fetch` 的 `bodyFile` / `saveTo` 是 SDK 2.15 的宿主能力，只在 3.3.4 之后的下一版 Jarvis 里有（开发构建的版本号还是 3.3.4）；
  **推送之前改成带这两样的那一版**——正式发布的 3.3.4 不认这两个字段，传上去的是一个空请求体，每一张都会失败。

## Related Links

- Jarvis 侧：`jarvis-mac` `specs/20261102-153251-files-image-resize-tinypng` P（扩展）与 H（`net.fetch` 的 `bodyFile` / `saveTo`）
- 扩展点：[docs/10-settings.md](../../docs/10-settings.md)「设置 › 文件 · 文件动作」；`net.fetch`：[docs/06-capabilities.md](../../docs/06-capabilities.md)「`network.https`」
- TinyPNG API：<https://tinypng.com/developers/reference>
