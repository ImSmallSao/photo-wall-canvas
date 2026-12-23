FROM php:8.3-cli-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libpng-dev libjpeg62-turbo-dev libwebp-dev \
    && docker-php-ext-configure gd --with-jpeg --with-webp \
    && docker-php-ext-install -j2 gd exif \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN mkdir -p data uploads image thumbnails library \
    && chown www-data:www-data data uploads image thumbnails
USER www-data
EXPOSE 8000
CMD ["php","-d","upload_max_filesize=64M","-d","post_max_size=128M","-d","memory_limit=384M","-S","0.0.0.0:8000","router.php"]
