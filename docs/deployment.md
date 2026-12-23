# 本机安装和迁移

## Docker Compose

在项目根目录运行 `docker compose up -d --build`。浏览器打开 http://127.0.0.1:8000/ ，创建管理员并使用独立的强密码。所有用户共享同一份内容，首次启动请勿开放网络访问。通过 `docker compose logs wall` 检查错误，日志可能包含文件名，请先脱敏。

可复制 `.env.example` 为 `.env` 调整本机端口、归档天数和照片来源。Compose 将来源只读挂载到容器的 `/app/library`。默认使用项目里的 `library/`，没有外部照片时也可以直接上传。只选择愿意分享给所有账号的目录，确保容器用户可读取。切换来源前清理照片列表缓存，原有的同名相对路径可能指向新照片。

## PHP

使用 PHP 8.1+ CLI，开启 session、fileinfo、exif 和 GD（JPEG、PNG、WebP）。确保运行用户可以创建并写入 data、image、uploads、thumbnails。使用 `php -S 127.0.0.1:8000 router.php`。PHP 方式直接读取环境变量，不会加载 .env。可在启动前设置 PHOTO_WALL_LIBRARY 指向一个只读照片目录。上传限制由 PHP 的 upload_max_filesize 和 post_max_size 控制。

## 迁移和备份

1. 先在原实例导出带资源的 ZIP，妥善保管原实例和备份。ZIP 可能包含真实照片和元数据。
2. 在新实例中选择「导入项目」，核对项目预览后新建照片墙。仅有 JSON 时需要另行提供所引用的文件。旧版服务器绝对路径和第三方相册缓存不会自动迁移。
3. 检查缩略图、原图、背景音乐和页面数量，再决定是否停用旧实例。
4. 整机备份前停止写入。Docker 使用 `docker compose stop`，备份 data、image、uploads、thumbnails 四个命名卷及外部照片目录。不要使用带 -v 的 down 命令删除卷。PHP 模式备份同名目录。恢复时在停机状态下还原到原位置，保持权限一致。
5. 升级前先在副本验证恢复。账号文件、备份及浏览器草稿都应按私人数据保管。
