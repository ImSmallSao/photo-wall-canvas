# Photo Wall Canvas · Beta

A self-hosted photo canvas with multiple pages, curved connections, decorations, music and portable project archives. [中文](README.md)

For local use with trusted users only. Run `docker compose up -d --build` or `php -S 127.0.0.1:8000 router.php` with PHP 8.1+, sessions, fileinfo, EXIF and GD. Open http://127.0.0.1:8000/ and create the first administrator. The UI is in Chinese. Import [the sample project](examples/journey.json) using 导入项目.

Keep the router enabled. Never serve this directory directly. All accounts share a library. Use only trusted projects and media. Docker mounts ./library read-only and stores application data in named volumes. Back up the volumes and originals before upgrades. See [security](SECURITY.md), [tests](README-local.md) and [licenses](THIRD_PARTY_NOTICES.md).
