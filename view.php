<?php

use Photobooth\Enum\FolderEnum;
use Photobooth\Service\ApplicationService;
use Photobooth\Service\LanguageService;
use Photobooth\Utility\PathUtility;

require_once __DIR__ . '/lib/boot.php';

$imageParam = $_GET['image'] ?? '';
$image = basename((string) $imageParam);

if ($image === '') {
    http_response_code(400);
    echo 'No image specified.';
    exit();
}

$imagePath = FolderEnum::IMAGES->absolute() . DIRECTORY_SEPARATOR . $image;
if (!is_file($imagePath)) {
    http_response_code(404);
    echo 'Image not found.';
    exit();
}

$extension = strtolower(pathinfo($imagePath, PATHINFO_EXTENSION));
$isVideo = in_array($extension, ['mp4', 'mov', 'webm'], true);
$mime = match ($extension) {
    'png' => 'image/png',
    'gif' => 'image/gif',
    default => 'image/jpeg',
};
$imageUrl = PathUtility::getPublicPath('api/download.php?image=' . rawurlencode($image) . '&inline=1');
$downloadUrl = PathUtility::getPublicPath('api/download.php?image=' . rawurlencode($image));
$languageService = LanguageService::getInstance();
$appTitle = ApplicationService::getInstance()->getTitle();
$startScreenTitle = trim((string) ($config['start_screen']['title'] ?? ''));
$viewerFallbackTitle = $startScreenTitle !== '' ? $startScreenTitle : $appTitle;
$pageTitle = $appTitle . ' - ' . $languageService->translate('viewer_photo_title');
$downloadLabel = $languageService->translate('download');
$eventTitleLines = $config['event']['enabled']
    ? array_values(array_filter([
        $config['event']['textLeft'] ?? '',
        $config['event']['textRight'] ?? '',
    ], static fn ($line) => $line !== ''))
    : [$viewerFallbackTitle];

if ($eventTitleLines === []) {
    $eventTitleLines = [$viewerFallbackTitle];
}
// Hochzeits-Design wie auf der Fotobox (Tannengrün, Gold, Cinzel/Tangerine)
$isWedding = ($config['ui']['style'] ?? '') === 'wedding';
$fontBase = PathUtility::getPublicPath('resources/fonts/wedding/');

// Public event hosts may expose this viewer and api/download.php, but still 404
// the usual Photobooth assets under /resources, /node_modules, /private and
// api/settings.php. Keep this page self-contained unless those asset paths are
// available again. As a consequence, shared JS/CSS, Font Awesome icons and the
// actual configured custom font files are not used here.
?>
<!DOCTYPE html>
<html lang="<?= htmlspecialchars($config['ui']['language'] ?? 'en') ?>">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <meta name="theme-color" content="<?= $isWedding ? "#0e2725" : htmlspecialchars($config['colors']['status_bar'] ?? '#000000') ?>">
    <title><?= htmlspecialchars($pageTitle) ?></title>
    <link rel="icon" href='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="%23<?= ltrim(htmlspecialchars($config['colors']['primary'] ?? '222222'), '#') ?>"/><circle cx="32" cy="32" r="14" fill="white"/><circle cx="32" cy="32" r="6" fill="%23<?= ltrim(htmlspecialchars($config['colors']['secondary'] ?? '555555'), '#') ?>"/></svg>'>
    <style>
        :root {
            --viewer-bg: <?= htmlspecialchars($config['colors']['primary_light'] ?? '#f4f4f4') ?>;
            --viewer-surface: #ffffff;
            --viewer-primary: <?= htmlspecialchars($config['colors']['primary'] ?? '#222222') ?>;
            --viewer-secondary: #6f675f;
            --viewer-font: #1f1f1f;
            --viewer-border: color-mix(in srgb, var(--viewer-primary), white 82%);
            --viewer-button: <?= htmlspecialchars($config['colors']['primary'] ?? '#222222') ?>;
            --viewer-button-text: #ffffff;
        }

        * {
            box-sizing: border-box;
        }

        body {
            margin: 0;
            min-height: 100vh;
            font-family: Inter, "Avenir Next", "Segoe UI", sans-serif;
            color: var(--viewer-font);
            background: var(--viewer-bg);
            display: grid;
            place-items: center;
            padding: 16px;
        }

        .viewer {
            width: min(920px, 100%);
            background: transparent;
        }

        .viewer__inner {
            background: var(--viewer-surface);
            border-radius: 20px;
            padding: 20px;
            display: flex;
            flex-direction: column;
            gap: 18px;
            border: 1px solid var(--viewer-border);
            box-shadow: 0 18px 40px color-mix(in srgb, var(--viewer-primary), transparent 88%);
        }

        .viewer__title {
            text-align: center;
            display: flex;
            flex-direction: column;
            gap: 4px;
            color: var(--viewer-primary);
            font-family: "Baskerville", "Times New Roman", "Georgia", serif;
            font-style: italic;
            font-weight: 600;
            font-size: clamp(28px, 4.8vw, 40px);
            line-height: 1.05;
            letter-spacing: 0;
        }

        .viewer__accent {
            height: 4px;
            border-radius: 999px;
            background: linear-gradient(90deg, var(--viewer-primary), color-mix(in srgb, var(--viewer-primary), white 28%));
        }

        .viewer__media {
            min-height: min(40vh, 320px);
            max-height: 70vh;
            border-radius: 16px;
            overflow: hidden;
            background: color-mix(in srgb, var(--viewer-bg), white 45%);
            border: 1px solid var(--viewer-border);
            display: grid;
            place-items: center;
            padding: 12px;
        }

        .viewer__media img,
        .viewer__media video {
            display: block;
            max-width: 100%;
            max-height: min(60vh, 720px);
            width: auto;
            height: auto;
            object-fit: contain;
            border-radius: 10px;
        }

        .viewer__actions {
            display: flex;
            justify-content: center;
        }

        .viewer__download {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-height: 52px;
            padding: 0 22px;
            border-radius: 999px;
            text-decoration: none;
            font-weight: 700;
            color: var(--viewer-button-text);
            background: var(--viewer-button);
            box-shadow: 0 10px 24px color-mix(in srgb, var(--viewer-primary), transparent 82%);
        }

        @media (max-width: 540px) {
            .viewer__inner {
                padding: 14px;
            }

            .viewer__media img,
            .viewer__media video {
                max-height: 52vh;
            }
        }
    </style>
<?php if ($isWedding): ?>
    <style>
        @font-face {
            font-display: swap;
            font-family: 'Cinzel';
            font-weight: 400 900;
            src: url('<?= htmlspecialchars($fontBase) ?>Cinzel.ttf') format('truetype');
        }
        @font-face {
            font-display: swap;
            font-family: 'Tangerine';
            font-weight: 400;
            src: url('<?= htmlspecialchars($fontBase) ?>Tangerine-Regular.ttf') format('truetype');
        }
        @font-face {
            font-display: swap;
            font-family: 'EB Garamond';
            font-weight: 400 800;
            src: url('<?= htmlspecialchars($fontBase) ?>EBGaramond.ttf') format('truetype');
        }

        :root {
            --wedding-bg: #0e2725;
            --wedding-gold: #be9847;
            --wedding-gold-light: #d2b880;
        }

        html {
            background: var(--wedding-bg);
        }

        body {
            font-family: 'EB Garamond', Georgia, serif;
            color: #fff;
            background: var(--wedding-bg);
            padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
            grid-template-columns: minmax(0, 1fr);
            justify-items: center;
        }

        .viewer__inner {
            background: transparent;
            border: 0;
            box-shadow: none;
            padding: 8px 0;
            gap: 20px;
        }

        .viewer__title {
            flex-direction: row;
            flex-wrap: wrap;
            justify-content: center;
            align-items: center;
            gap: 0 0.4em;
            color: #fff;
            font-family: 'Tangerine', 'Snell Roundhand', cursive;
            font-style: normal;
            font-weight: 400;
            font-size: clamp(56px, 16vw, 96px);
            line-height: 1;
        }

        .viewer__heart {
            color: var(--wedding-gold);
            font-family: Georgia, serif;
            font-size: 0.35em;
        }

        .viewer__accent {
            width: min(18rem, 50%);
            height: 0;
            margin: -6px auto 0;
            border-top: 2px solid var(--wedding-gold);
            border-radius: 0;
            background: none;
        }

        .viewer__media {
            min-height: 0;
            padding: 0;
            border: 0;
            border-radius: 12px;
            background: transparent;
        }

        .viewer__media img,
        .viewer__media video {
            border-radius: 12px;
            box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        }

        .viewer__download {
            min-height: 60px;
            padding: 0 32px;
            border-radius: 10px;
            border: 1px solid #a8833a;
            font-family: 'Cinzel', Georgia, serif;
            font-weight: 600;
            font-size: 18px;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--wedding-bg);
            background: linear-gradient(160deg, #e6d3a3 0%, #d2b880 45%, #be9847 100%);
            box-shadow:
                inset 0 0 0 4px rgba(255, 255, 255, 0.22),
                inset 0 0 0 5px rgba(168, 131, 58, 0.8),
                0 8px 24px rgba(0, 0, 0, 0.35);
        }
    </style>
<?php endif; ?>
</head>
<body>
    <main class="viewer">
        <div class="viewer__inner">
            <header class="viewer__title">
                <?php foreach ($eventTitleLines as $i => $line): ?>
                    <?php if ($isWedding && $i > 0): ?>
                        <span class="viewer__heart" aria-hidden="true">&#9829;</span>
                    <?php endif; ?>
                    <span><?= htmlspecialchars($line) ?></span>
                <?php endforeach; ?>
            </header>
            <div class="viewer__accent"></div>

            <div class="viewer__media" aria-label="Captured media preview">
                <?php if ($isVideo): ?>
                    <video src="<?= htmlspecialchars($imageUrl) ?>" controls playsinline controlsList="nodownload">
                        <?= htmlspecialchars($languageService->translate('viewer_video_fallback')) ?>
                    </video>
                <?php else: ?>
                    <img id="viewer-image" src="<?= htmlspecialchars($imageUrl) ?>" alt="Captured photo">
                <?php endif; ?>
            </div>

            <div class="viewer__actions">
                <a class="viewer__download" href="<?= htmlspecialchars($downloadUrl) ?>" download="download">
                    <?= htmlspecialchars($downloadLabel) ?>
                </a>
            </div>
        </div>
    </main>
</body>
</html>
