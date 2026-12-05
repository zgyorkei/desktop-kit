declare const MIN_7ZIP: readonly [number, number];
/** The version 7z.exe prints ("7-Zip 26.03 (x64) : ...", "7-Zip [64] 16.04 : ..."), or null. */
declare function parse7zipVersion(output: string): [number, number] | null;
declare const atLeast: (v: readonly [number, number], min?: readonly [number, number]) => boolean;
interface Locate7zipOptions {
    env?: NodeJS.ProcessEnv;
    /** Test only. */
    exists?: (file: string) => boolean;
    /** Test only: runs `7z.exe i` and returns its output. */
    run?: (exe: string, args: string[]) => string;
}
/** The installed 7-Zip: SEVENZIP_PATH, else C:\Program Files\7-Zip\7z.exe; refused below 26.03 or when bundled. */
declare function locate7zip(o?: Locate7zipOptions): {
    exe: string;
    version: string;
};

/** A Google API key (Firebase's apiKey too). */
declare const GOOGLE_API_KEY: RegExp;
/** A Google OAuth client id. */
declare const GOOGLE_CLIENT_ID: RegExp;
/** A Google OAuth client secret. */
declare const GOOGLE_CLIENT_SECRET: RegExp;
/** Every file under a folder. */
declare function filesUnder(dir: string): string[];
/** The values a web build must not hold, read from config files (Firebase's apiKey, projectId, appId) and named environment variables. */
declare function forbiddenValuesFrom(o: {
    configFiles?: string[];
    envNames?: string[];
    env?: NodeJS.ProcessEnv;
    keys?: string[];
}): string[];
/** The web build's files holding a Google API key, a client id or one of the forbidden values. */
declare function webBuildLeaks(dir: string, forbidden?: readonly string[]): string[];
/** Throws, naming the files, when the web build holds what it must not. */
declare function assertCleanWebBuild(dir: string, forbidden?: readonly string[], hint?: string): void;
/** The secret values in the app's secret files (Google API keys and OAuth client secrets), to look for in the package. */
declare function secretValuesFrom(files: readonly string[]): string[];
interface PackageCheck {
    /** electron-builder's appOutDir (win-unpacked). */
    appOutDir: string;
    /** The files in app.asar (@electron/asar listPackage). */
    listAsar: (asarPath: string) => string[];
    /** File names that are never packaged (.env, oauth-client.json, app-config.json, google-session.bin). */
    secretNames: readonly string[];
    /** Values that must appear nowhere in app.asar or the unpacked files. */
    secretValues: readonly string[];
}
/** What leaked into the package: secret files by name (inside app.asar and in resources), and secret values. */
declare function packageLeaks(c: PackageCheck): string[];
/** Fails the build when a secret reached the package, and discards the build first. */
declare function assertNoSecrets(c: PackageCheck): void;
/** The stub's version: electron-winstaller (Squirrel) vendors 7-Zip 16.04, so it is replaced by this stub. */
declare const SQUIRREL_STUB_VERSION = "0.0.0-stub";
/** Throws when the real electron-winstaller is installed in the app (its 7-Zip 16.04 in node_modules). */
declare function assertSquirrelStubbed(projectDir: string): void;

/** The app's update feed: its site's folder (desktop-kit/update/server answers there) and its channel. */
interface UpdateFeedOptions {
    url: string;
    channel?: string;
}
/**
 * electron-builder's publish entry for the feed. With it, a build writes <channel>.yml and the installer's blockmap
 * beside the installer and app-update.yml into the app; `publish: 'never'` keeps electron-builder from uploading.
 */
declare function feedPublishConfig(f: UpdateFeedOptions): {
    useMultipleRangeRequest: boolean;
    channel?: string | undefined;
    provider: "generic";
    url: string;
}[];
/**
 * electron-builder 26 only: 27 removes ELECTRON_BUILDER_7ZIP_PATH (setting it fails the build), and the installed
 * 7-Zip 26.03+ reaches electron-builder only through it.
 */
declare function assertElectronBuilder26(version: string): void;
interface FeedFile {
    name: string;
    size: number;
    /** base64, as the feed file states it */
    sha512: string;
}
/**
 * The installer's name with its version in it ("SmakMal-Setup.exe" for 0.2.0: "SmakMal-Setup-0.2.0.exe"): electron-
 * updater finds the previous version's blockmap by putting the old version where the new one is in the name, so a
 * name without its version would compare the new installer with itself.
 */
declare function versionedName(name: string, version: string): string;
interface CollectFeedOptions {
    /** The build folder buildInstaller made (it holds <channel>.yml, the installer and its blockmap). */
    buildDir: string;
    /** Where the feed's files go, for the user to upload to the app's private storage. */
    outDir: string;
    channel?: string;
}
/**
 * The feed's files from one build, into `outDir`: <channel>.yml, the installer and its blockmap, renamed with the
 * version (versionedName) and the yml rewritten to match; each file checked against the yml's sha512 and size. It
 * uploads nothing: the upload to private storage is the user's step (keep the earlier versions' blockmaps there).
 */
declare function collectFeed(o: CollectFeedOptions): {
    version: string;
    yml: string;
    files: FeedFile[];
};

interface InstallerOptions {
    /** The app's desktop package (its package.json gives the version and author, its node_modules electron-builder). */
    projectDir: string;
    productName: string;
    appId: string;
    /** The installer's fixed file name (a download link points at it), e.g. "SmakMal-Setup.exe". */
    setupName: string;
    /** The .ico for the app and the installer. */
    icon: string;
    /** The allow-list of the app's files; the secret names are always excluded too. */
    files?: string[];
    /** Kept outside app.asar: native modules, a library that reads its own files from disk. */
    asarUnpack?: string[];
    /** Copied beside app.asar (resources/<to>): the web build, a browser. */
    extraResources?: {
        from: string;
        to: string;
    }[];
    /** File names that are never packaged. */
    secretNames: string[];
    /** The app's secret files (.env, oauth-client.json): their keys and client secrets are looked for in the package. */
    secretFiles?: string[];
    /** More values the package must not hold. */
    secretValues?: string[];
    /** The web build, checked before anything is built: it must not hold these values, any Google API key or client id. */
    web?: {
        dir: string;
        forbidden: string[];
        hint?: string;
    };
    /**
     * The installer's kind. 'oneClick' (the default): it installs without a page and starts the app. 'assisted': a
     * welcome page, the install mode (only for the current user unless run as an administrator), the install folder,
     * the progress and a finish page whose "Run <app>" box starts unticked: the app starts only if the user ticks it.
     */
    installer?: InstallerKind;
    /** Start with Windows (hidden) on a fresh install: desktop-kit's NSIS include. Off by default. */
    startWithWindows?: boolean;
    /** The app's own NSIS include, instead (it may !include desktop-kit's start-with-windows.nsh). */
    nsisInclude?: string;
    /**
     * The app updates itself from this feed (desktop-kit/update): the build writes <channel>.yml, the installer's
     * blockmap (differential downloads) and the app's app-update.yml; collectFeed gathers them for the upload.
     */
    update?: UpdateFeedOptions;
    /** Where the builds go; <projectDir>/release by default. */
    releaseDir?: string;
    /** 7-Zip's compression level, 7 by default (9 needs more memory than a busy machine has). */
    compressionLevel?: string;
    log?: (line: string) => void;
}
type InstallerKind = 'oneClick' | 'assisted';
declare const DEFAULT_SECRET_NAMES: string[];
declare const TOOLSETS: {
    readonly nsis: "1.2.1";
    readonly winCodeSign: "1.1.0";
};
/** desktop-kit's own folders shipped in the package (the stub, the NSIS include). */
declare function kitFolder(name: 'stubs' | 'installer'): string;
/** The electron-builder configuration. Pure: the build folder and the Electron dist folder are given. */
declare function installerConfig(o: InstallerOptions, ctx: {
    buildDir: string;
    electronDist: string;
    version: string;
    author: string;
    afterPack?: (c: {
        appOutDir: string;
    }) => Promise<void> | void;
}): {
    afterPack?: ((c: {
        appOutDir: string;
    }) => Promise<void> | void) | undefined;
    publish?: {
        useMultipleRangeRequest: boolean;
        channel?: string | undefined;
        provider: "generic";
        url: string;
    }[] | undefined;
    appId: string;
    productName: string;
    executableName: string;
    copyright: string;
    directories: {
        output: string;
    };
    electronDist: string;
    files: string[];
    npmRebuild: boolean;
    asar: boolean;
    asarUnpack: string[];
    extraResources: {
        from: string;
        to: string;
    }[];
    toolsets: {
        readonly nsis: "1.2.1";
        readonly winCodeSign: "1.1.0";
    };
    win: {
        icon: string;
        signtoolOptions: {
            signingHashAlgorithms: string[];
        };
    };
    nsis: {
        include?: string | undefined;
        artifactName: string;
        uninstallDisplayName: string;
        differentialPackage?: boolean | undefined;
        createDesktopShortcut: boolean;
        createStartMenuShortcut: boolean;
        shortcutName: string;
        runAfterFinish: boolean;
        deleteAppDataOnUninstall: boolean;
        allowElevation?: boolean | undefined;
        allowToChangeInstallationDirectory?: boolean | undefined;
        oneClick: boolean;
        perMachine: boolean;
    };
};
/** Builds the installer: the guards, the installed 7-Zip, electron-builder, the secret check before the installer. */
declare function buildInstaller(o: InstallerOptions): Promise<{
    buildDir: string;
    setup: string;
    unpacked: string;
}>;

export { DEFAULT_SECRET_NAMES, GOOGLE_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, MIN_7ZIP, SQUIRREL_STUB_VERSION, TOOLSETS, assertCleanWebBuild, assertElectronBuilder26, assertNoSecrets, assertSquirrelStubbed, atLeast, buildInstaller, collectFeed, feedPublishConfig, filesUnder, forbiddenValuesFrom, installerConfig, kitFolder, locate7zip, packageLeaks, parse7zipVersion, secretValuesFrom, versionedName, webBuildLeaks };
export type { CollectFeedOptions, FeedFile, InstallerKind, InstallerOptions, Locate7zipOptions, PackageCheck, UpdateFeedOptions };
