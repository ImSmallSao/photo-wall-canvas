<?php
// Only logical paths under library/ are sent to the browser.
function photoLibrary(): array {
    $root = realpath(getenv('PHOTO_WALL_LIBRARY') ?: __DIR__.'/../library');
    return $root && is_dir($root) && is_readable($root) ? ['library'=>$root] : [];
}
