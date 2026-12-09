/// <reference types="vite-plugin-electron/electron-env" />

declare namespace NodeJS {
	interface ProcessEnv {
		/**
		 * The built directory structure
		 *
		 * ```tree
		 * ├─┬─┬ dist
		 * │ │ └── index.html
		 * │ │
		 * │ ├─┬ dist-electron
		 * │ │ ├── main.js
		 * │ │ └── preload.js
		 * │
		 * ```
		 */
		APP_ROOT: string;
		/** /dist/ or /public/ */
		VITE_PUBLIC: string;
	}
}

// Auto-update event shape (mirrors UpdateEvent in electron/updater.ts)
interface UpdateEvent {
	state:
		| "idle"
		| "checking"
		| "available"
		| "not-available"
		| "downloading"
		| "downloaded"
		| "error";
	currentVersion: string;
	latestVersion?: string;
	progress?: number;
	error?: string;
	manual?: boolean;
}

type CreatorResult = {
	success: boolean;
	session?: import("./claude-runtime/create/creatorSession").CreatorSession;
	error?: string;
};

type ClaudeEditResult = {
	success: boolean;
	session?: import("./claude-runtime/edit/editSession").EditSession;
	error?: string;
};

// Used in Renderer process, expose in `preload.ts`
interface Window {
	electronAPI: {
		invokeNativeBridge: <TData = unknown>(
			request: import("../src/native/contracts").NativeBridgeRequest,
		) => Promise<import("../src/native/contracts").NativeBridgeResponse<TData>>;
		getSources: (opts: Electron.SourcesOptions) => Promise<ProcessedDesktopSource[]>;
		switchToEditor: () => Promise<void>;
		openAIVideoCreator: () => Promise<{ success: boolean; windowId?: number; error?: string }>;
		switchToHud: () => Promise<void>;
		startNewRecording: () => Promise<{ success: boolean; error?: string }>;
		openSourceSelector: (options?: { skipPermissionCheck?: boolean }) => Promise<{
			opened: boolean;
			reason?: string;
			access?: {
				success: boolean;
				granted: boolean;
				status: string;
				error?: string;
			};
		}>;
		selectSource: (source: ProcessedDesktopSource) => Promise<ProcessedDesktopSource | null>;
		getSelectedSource: () => Promise<ProcessedDesktopSource | null>;
		requestCameraAccess: () => Promise<{
			success: boolean;
			granted: boolean;
			status: string;
			error?: string;
		}>;
		requestScreenAccess: () => Promise<{
			success: boolean;
			granted: boolean;
			status: string;
			error?: string;
		}>;
		requestNativeMacCursorAccess: () => Promise<{
			success: boolean;
			granted: boolean;
			status: string;
			error?: string;
		}>;
		assetBaseUrl: string;
		getAssetBasePath: () => Promise<string | null>;
		ensureCaptionModel: () => Promise<string>;
		storeRecordedVideo: (
			videoData: ArrayBuffer,
			fileName: string,
		) => Promise<{
			success: boolean;
			path?: string;
			session?: import("../src/lib/recordingSession").RecordingSession;
			message?: string;
			error?: string;
		}>;
		storeRecordedSession: (
			payload: import("../src/lib/recordingSession").StoreRecordedSessionInput,
		) => Promise<{
			success: boolean;
			path?: string;
			session?: import("../src/lib/recordingSession").RecordingSession;
			message?: string;
			error?: string;
		}>;
		openRecordingStream: (fileName: string) => Promise<{ success: boolean; error?: string }>;
		appendRecordingChunk: (
			fileName: string,
			chunk: ArrayBuffer,
		) => Promise<{ success: boolean; error?: string }>;
		closeRecordingStream: (fileName: string) => Promise<{ success: boolean; error?: string }>;
		getRecordedVideoPath: () => Promise<{
			success: boolean;
			path?: string;
			message?: string;
			error?: string;
		}>;
		setRecordingState: (
			recording: boolean,
			recordingId?: number,
			cursorCaptureMode?: import("../src/lib/recordingSession").CursorCaptureMode,
		) => Promise<void>;
		isNativeWindowsCaptureAvailable: () => Promise<{
			success: boolean;
			available: boolean;
			helperPath?: string;
			reason?: string;
			error?: string;
		}>;
		isNativeMacCaptureAvailable: () => Promise<{
			success: boolean;
			available: boolean;
			helperPath?: string;
			reason?: "unsupported-platform" | "missing-helper" | string;
			error?: string;
		}>;
		startNativeWindowsRecording: (
			request: import("../src/lib/nativeWindowsRecording").NativeWindowsRecordingRequest,
		) => Promise<import("../src/lib/nativeWindowsRecording").NativeWindowsRecordingStartResult>;
		stopNativeWindowsRecording: (discard?: boolean) => Promise<{
			success: boolean;
			path?: string;
			session?: import("../src/lib/recordingSession").RecordingSession;
			message?: string;
			discarded?: boolean;
			error?: string;
		}>;
		pauseNativeWindowsRecording: () => Promise<{
			success: boolean;
			error?: string;
		}>;
		resumeNativeWindowsRecording: () => Promise<{
			success: boolean;
			error?: string;
		}>;
		startNativeMacRecording: (
			request: import("../src/lib/nativeMacRecording").NativeMacRecordingRequest,
		) => Promise<import("../src/lib/nativeMacRecording").NativeMacRecordingStartResult>;
		pauseNativeMacRecording: () => Promise<{
			success: boolean;
			error?: string;
		}>;
		resumeNativeMacRecording: () => Promise<{
			success: boolean;
			error?: string;
		}>;
		stopNativeMacRecording: (discard?: boolean) => Promise<{
			success: boolean;
			path?: string;
			session?: import("../src/lib/recordingSession").RecordingSession;
			message?: string;
			discarded?: boolean;
			error?: string;
		}>;
		attachNativeMacWebcamRecording: (payload: {
			screenVideoPath: string;
			recordingId: number;
			webcam: import("../src/lib/recordingSession").RecordedVideoAssetInput;
			cursorCaptureMode?: import("../src/lib/recordingSession").CursorCaptureMode;
		}) => Promise<{
			success: boolean;
			path?: string;
			session?: import("../src/lib/recordingSession").RecordingSession;
			message?: string;
			error?: string;
		}>;
		discardCursorTelemetry: (recordingId: number) => Promise<void>;
		getCursorTelemetry: (videoPath?: string) => Promise<{
			success: boolean;
			samples: CursorTelemetryPoint[];
			clicks: number[];
			message?: string;
			error?: string;
		}>;
		onStopRecordingFromTray: (callback: () => void) => () => void;
		openExternalUrl: (url: string) => Promise<{ success: boolean; error?: string }>;
		pickExportSavePath: (
			fileName: string,
			exportFolder?: string,
		) => Promise<{
			success: boolean;
			path?: string;
			message?: string;
			canceled?: boolean;
			error?: string;
		}>;
		writeExportToPath: (
			videoData: ArrayBuffer,
			filePath: string,
		) => Promise<{
			success: boolean;
			path?: string;
			message?: string;
			error?: string;
		}>;
		saveIntroVideo: (videoData: ArrayBuffer) => Promise<{
			success: boolean;
			path?: string;
			error?: string;
		}>;
		saveGuideDoc: (
			content: string,
			defaultFileName: string,
			format: "html" | "md",
		) => Promise<{
			success: boolean;
			path?: string;
			canceled?: boolean;
			error?: string;
		}>;
		deleteTempFile: (filePath: string) => Promise<{
			success: boolean;
			error?: string;
		}>;
		concatVideos: (
			inputPaths: string[],
			outputPath: string,
		) => Promise<{ success: boolean; error?: string }>;
		quickTrimExport: (
			inputPath: string,
			outputPath: string,
			segments: Array<{ startMs: number; endMs: number }>,
		) => Promise<{ success: boolean; error?: string }>;
		flattenVideoClips: (
			segments: Array<{ sourcePath: string; startMs: number; endMs: number }>,
		) => Promise<{ success: boolean; tempPath?: string; error?: string }>;
		assembleSmartExport: (options: {
			outputPath: string;
			renderedPath: string;
			cleanupRenderedFile?: boolean;
			width: number;
			height: number;
			fps: number;
			bitrate?: number;
			segments: Array<
				| { kind: "copy"; sourcePath: string; startMs: number; endMs: number }
				| { kind: "rendered"; startMs: number; endMs: number }
			>;
		}) => Promise<{ success: boolean; error?: string }>;
		remuxExport: (
			inputPath: string,
			outputPath: string,
		) => Promise<{ success: boolean; error?: string; mode?: "remux" | "transcode" }>;
		optimizeGif: (
			filePath: string,
			loop?: boolean,
			sizePreset?: "small" | "medium" | "large" | "original",
		) => Promise<{
			success: boolean;
			originalBytes?: number;
			optimizedBytes?: number;
			error?: string;
		}>;
		convertVideoToGif: (
			inputPath: string,
			outputPath: string,
			options: {
				fps: number;
				width: number;
				height: number;
				loop: boolean;
				sizePreset?: "small" | "medium" | "large" | "original";
				segments?: Array<{ startMs: number; endMs: number }>;
				crop?: { x: number; y: number; width: number; height: number };
			},
		) => Promise<{ success: boolean; outputBytes?: number; error?: string }>;
		saveExportedVideo: (
			videoData: ArrayBuffer,
			fileName: string,
		) => Promise<{ success: boolean; path?: string; message?: string; canceled?: boolean }>;
		saveScreenshot: (
			imageData: ArrayBuffer,
			fileName: string,
		) => Promise<{ success: boolean; path?: string; canceled?: boolean; error?: string }>;
		openVideoFilePicker: () => Promise<{ success: boolean; path?: string; canceled?: boolean }>;
		openAIReferenceFilePicker: () => Promise<{
			success: boolean;
			canceled?: boolean;
			assets?: import("../src/lib/ai/mediaContext").MediaContextAsset[];
			error?: string;
		}>;
		analyzeAIReferenceAssets: (assetIds: string[]) => Promise<{
			success: boolean;
			assets?: import("../src/lib/ai/mediaContext").MediaContextAsset[];
			error?: string;
		}>;
		getAIReferenceVisionData: (
			assetId: string,
			timeSeconds?: number,
		) => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
		getAIReferenceContactSheet: (
			assetId: string,
			frameCount?: number,
		) => Promise<{
			success: boolean;
			dataUrl?: string;
			frameTimesSeconds?: number[];
			error?: string;
		}>;
		releaseAIReferenceAssets: (assetIds: string[]) => Promise<{ success: boolean }>;
		setCurrentVideoPath: (path: string) => Promise<{ success: boolean }>;
		setCurrentRecordingSession: (
			session: import("../src/lib/recordingSession").RecordingSession | null,
		) => Promise<{
			success: boolean;
			session?: import("../src/lib/recordingSession").RecordingSession;
		}>;
		getCurrentVideoPath: () => Promise<{ success: boolean; path?: string }>;
		getCurrentRecordingSession: () => Promise<{
			success: boolean;
			session?: import("../src/lib/recordingSession").RecordingSession;
		}>;
		readBinaryFile: (filePath: string) => Promise<{
			success: boolean;
			data?: ArrayBuffer;
			path?: string;
			message?: string;
			error?: string;
		}>;
		preparePreviewAudioTrack: (filePath: string) => Promise<{
			success: boolean;
			path?: string | null;
			message?: string;
			error?: string;
		}>;
		clearCurrentVideoPath: () => Promise<{ success: boolean }>;
		mergeVideoAudio: (
			videoPath: string,
			audioPath: string,
		) => Promise<{ success: boolean; error?: string }>;
		saveNarrationAudio: (
			data: ArrayBuffer,
		) => Promise<{ success: boolean; path?: string; error?: string }>;
		openAudioFilePicker: () => Promise<{
			success: boolean;
			path?: string;
			canceled?: boolean;
			error?: string;
		}>;
		muxNarrationAudio: (
			videoPath: string,
			segments: Array<{ audioPath: string; offsetMs: number }>,
			music?: {
				audioPath: string;
				volume: number;
				duckWindows: Array<{ startMs: number; endMs: number }>;
			} | null,
			muteOriginal?: boolean,
			sfx?: Array<{ audioPath: string; offsetMs: number; volume?: number }>,
		) => Promise<{ success: boolean; error?: string }>;
		autoSaveProject: (
			projectData: unknown,
			fileName: string,
		) => Promise<{ success: boolean; path?: string; error?: string }>;
		saveProjectFile: (
			projectData: unknown,
			suggestedName?: string,
			existingProjectPath?: string,
		) => Promise<{
			success: boolean;
			path?: string;
			message?: string;
			canceled?: boolean;
			error?: string;
		}>;
		loadProjectFile: (projectFolder?: string) => Promise<{
			success: boolean;
			path?: string;
			project?: unknown;
			message?: string;
			canceled?: boolean;
			error?: string;
		}>;
		loadCurrentProjectFile: () => Promise<{
			success: boolean;
			path?: string;
			project?: unknown;
			message?: string;
			canceled?: boolean;
			error?: string;
		}>;
		getPathForFile: (file: File) => string;
		loadProjectFileFromPath: (filePath: string) => Promise<{
			success: boolean;
			path?: string;
			project?: unknown;
			message?: string;
			canceled?: boolean;
			error?: string;
		}>;
		loadProjectByPath: (filePath: string) => Promise<{
			success: boolean;
			path?: string;
			project?: unknown;
			message?: string;
		}>;
		// ── Studio site cache (Phase 1 outputs) ──
		studioCacheGet: (url: string) => Promise<{
			success: boolean;
			expired?: boolean;
			reason?: string;
			ageMs?: number;
			entry?: {
				url: string;
				cachedAt: string;
				schemaVersion: number;
				demoSteps?: unknown[];
				landingPageContent?: unknown;
				brandInfo?: unknown;
				brandBrief?: unknown;
				designReferences?: unknown;
			};
		}>;
		studioCacheSet: (
			url: string,
			entry: unknown,
		) => Promise<{
			success: boolean;
			path?: string;
			error?: string;
		}>;
		studioCacheClear: (url?: string) => Promise<{
			success: boolean;
			cleared?: number;
		}>;
		studioCacheList: () => Promise<{
			success: boolean;
			entries: Array<{
				url: string;
				cachedAt: string;
				sizeKB: number;
				stepCount: number;
				hasBrandBrief: boolean;
			}>;
		}>;
		onMenuNewProject: (callback: () => void) => () => void;
		onMenuImportVideo: (callback: () => void) => () => void;
		onMenuNewRecording: (callback: () => void) => () => void;
		onMenuOpenWindowForRecording: (callback: () => void) => () => void;
		onMenuCreateVideo: (callback: () => void) => () => void;
		onMenuOpenVideo: (callback: () => void) => () => void;
		onMenuLoadProject: (callback: () => void) => () => void;
		onMenuAISettings: (callback: () => void) => () => void;
		onMenuSaveProject: (callback: () => void) => () => void;
		onMenuSaveProjectAs: (callback: () => void) => () => void;
		getPlatform: () => Promise<string>;
		revealInFolder: (
			filePath: string,
		) => Promise<{ success: boolean; error?: string; message?: string }>;
		saveAudioAs: (
			sourcePath: string,
			defaultFileName: string,
		) => Promise<{ success: boolean; path?: string; canceled?: boolean; error?: string }>;
		getShortcuts: () => Promise<Record<string, unknown> | null>;
		saveShortcuts: (shortcuts: unknown) => Promise<{ success: boolean; error?: string }>;
		updateGlobalShortcut: (binding: {
			key: string;
			ctrl?: boolean;
			shift?: boolean;
			alt?: boolean;
		}) => Promise<{ success: boolean }>;
		// AI features
		aiGetAllKeys: () => Promise<{
			keys: Record<string, string>;
			models: Record<string, string>;
			baseUrls: Record<string, string>;
		}>;
		aiAnalyze: (
			prompt: string,
			context?: string,
			modelOverride?: { provider: string; model: string },
		) => Promise<import("../src/lib/ai/types").AIServiceResult>;
		benchCaptureFrame: (args: {
			code: string;
			frame: number;
			briefId: string;
			sceneIndex: number;
		}) => Promise<
			{ success: true; path: string; bytes: number } | { success: false; error: string }
		>;
		aiGenerateJSON: (
			prompt: string,
			context?: string,
			schema?: Record<string, unknown>,
		) => Promise<{ success: boolean; data?: unknown; error?: string }>;
		aiAnalyzeImage: (
			prompt: string,
			imageBase64: string,
			systemPrompt?: string,
		) => Promise<import("../src/lib/ai/types").AIServiceResult>;
		aiCheckAvailability: () => Promise<import("../src/lib/ai/types").AIAvailability>;
		aiGetConfig: () => Promise<import("../src/lib/ai/types").AIServiceConfig>;
		aiSaveConfig: (
			config: Partial<import("../src/lib/ai/types").AIServiceConfig>,
		) => Promise<{ success: boolean }>;
		aiSaveProviderKey: (
			provider: string,
			credentials: { apiKey?: string; model?: string; baseUrl?: string },
		) => Promise<{ success: boolean; error?: string }>;
		aiTtsSynthesize: (
			text: string,
			voice?: string,
			options?: { language?: string; piperVoiceId?: string },
		) => Promise<{ success: boolean; audioPath?: string; error?: string }>;
		aiPiperStatus: () => Promise<{
			ready: boolean;
			binaryPath: string | null;
			installedVoices: string[];
			error?: string;
		}>;
		aiPiperVoices: (language?: string) => Promise<{
			voices: Array<import("./ai/piperVoices").PiperVoice>;
			installed: string[];
		}>;
		aiPiperDetectLanguage: (text: string) => Promise<{ language: string; voiceId: string }>;
		aiPiperDownloadVoice: (voiceId: string) => Promise<{ success: boolean; error?: string }>;
		onPiperVoiceDownloadProgress: (
			callback: (progress: {
				voiceId: string;
				downloadedBytes: number;
				totalBytes: number;
				percent: number;
			}) => void,
		) => () => void;
		aiPiperTts: (
			text: string,
			options?: { voiceId?: string; language?: string; speed?: number; autoDownload?: boolean },
		) => Promise<{
			success: boolean;
			audioPath?: string;
			voiceId?: string;
			error?: string;
		}>;
		aiMinimaxTts: (
			text: string,
			options?: {
				voiceId?: string;
				speed?: number;
				volume?: number;
				pitch?: number;
				model?: string;
			},
		) => Promise<{
			success: boolean;
			audioPath?: string;
			durationMs?: number;
			error?: string;
		}>;
		aiMinimaxTtsBatch: (
			items: Array<{
				text: string;
				sceneIndex: number;
				options?: {
					voiceId?: string;
					speed?: number;
					volume?: number;
					pitch?: number;
					model?: string;
				};
			}>,
		) => Promise<
			Array<{
				sceneIndex: number;
				result: {
					success: boolean;
					audioPath?: string;
					durationMs?: number;
					error?: string;
				};
			}>
		>;
		aiMinimaxVoices: () => Promise<{
			voices: Array<{
				id: string;
				name: string;
				description: string;
				gender: "male" | "female" | "neutral";
				tone: "warm" | "authoritative" | "energetic" | "calm" | "dramatic" | "playful";
			}>;
		}>;
		aiMinimaxImage: (
			prompt: string,
			options?: {
				aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4";
				count?: number;
				subjectReferenceUrl?: string;
			},
		) => Promise<{
			success: boolean;
			imagePaths?: string[];
			error?: string;
		}>;
		aiElevenlabsSfx: (
			prompt: string,
			options?: { durationSec?: number; promptInfluence?: number },
		) => Promise<{
			success: boolean;
			filePath?: string;
			cached?: boolean;
			error?: string;
		}>;
		aiElevenlabsSfxBatch: (
			items: Array<{
				prompt: string;
				options?: { durationSec?: number; promptInfluence?: number };
			}>,
		) => Promise<Array<{ success: boolean; filePath?: string; cached?: boolean; error?: string }>>;
		aiElevenlabsMusic: (
			prompt: string,
			options?: {
				durationSec?: number;
				forceInstrumental?: boolean;
				outputFormat?: string;
				seed?: number;
			},
		) => Promise<{
			success: boolean;
			audioPath?: string;
			songId?: string;
			durationSec?: number;
			error?: string;
		}>;
		aiSaveServiceKey: (
			service: "elevenlabs",
			apiKey: string,
		) => Promise<{ success: boolean; error?: string }>;
		aiGetServiceKey: (service: "elevenlabs") => Promise<{ apiKey: string }>;
		aiGenerateMusic: (
			mood: string,
			customPrompt?: string,
			videoDurationSec?: number,
			vocalMode?: string,
			lyrics?: string,
		) => Promise<{ success: boolean; audioPath?: string; durationSec?: number; error?: string }>;
		aiGenerateLyrics: (
			themePrompt: string,
			title?: string,
		) => Promise<{
			success: boolean;
			lyrics?: string;
			title?: string;
			styleTags?: string;
			error?: string;
		}>;
		musicLibraryList: () => Promise<
			Array<{
				path: string;
				name: string;
				createdAt: number;
				sizeBytes: number;
				label?: string;
				mood?: string;
				prompt?: string;
			}>
		>;
		musicLibraryDelete: (filePath: string) => Promise<{ success: boolean; error?: string }>;

		// Video generation
		aiGenerateVideo: (
			prompt: string,
			options?: {
				model?: string;
				durationSec?: number;
				resolution?: "720P" | "768P" | "1080P";
			},
		) => Promise<{
			success: boolean;
			videoPath?: string;
			width?: number;
			height?: number;
			error?: string;
		}>;
		aiGenerateVideoBatch: (
			clips: Array<{
				prompt: string;
				sceneIndex: number;
				model?: string;
				durationSec?: number;
				resolution?: "720P" | "768P" | "1080P";
			}>,
		) => Promise<
			Array<{
				sceneIndex: number;
				result: {
					success: boolean;
					videoPath?: string;
					width?: number;
					height?: number;
					error?: string;
				};
			}>
		>;

		// Lottie
		lottieSearch: (
			query: string,
			page?: number,
		) => Promise<{
			results: Array<{
				id: string;
				name: string;
				imageUrl: string;
				lottieUrl: string;
				bgColor: string;
			}>;
			error?: string;
		}>;
		lottiePopular: (page?: number) => Promise<{
			results: Array<{
				id: string;
				name: string;
				imageUrl: string;
				lottieUrl: string;
				bgColor: string;
			}>;
			error?: string;
		}>;
		lottieDownload: (
			lottieUrl: string,
			name: string,
		) => Promise<{ success: boolean; filePath?: string; error?: string }>;

		// Free music search (Openverse)
		freeMusicSearch: (
			query: string,
			page?: number,
			pageSize?: number,
		) => Promise<{
			results: Array<{
				id: string;
				title: string;
				creator: string;
				audioUrl: string;
				license: string;
				licenseUrl: string;
				durationMs: number;
				sourceUrl: string;
			}>;
			error?: string;
		}>;
		freeMusicDownload: (
			audioUrl: string,
			name: string,
		) => Promise<{ success: boolean; filePath?: string; error?: string }>;

		// Remotion SSR Export
		exportRemotion: (opts: {
			code: string;
			screenshots: string[];
			fps?: number;
			durationInFrames?: number;
			width?: number;
			height?: number;
			fileName?: string;
			musicPath?: string;
			musicVolume?: number;
		}) => Promise<{
			success: boolean;
			path?: string;
			canceled?: boolean;
			error?: string;
			stack?: string;
			logs?: string[];
		}>;
		onExportRemotionProgress: (callback: (percent: number) => void) => () => void;

		// YouTube
		youtubeIsConnected: () => Promise<boolean>;
		youtubeConnect: () => Promise<{ success: boolean; error?: string }>;
		youtubeDisconnect: () => Promise<{ success: boolean }>;
		youtubeSetCredentials: (
			clientId: string,
			clientSecret: string,
		) => Promise<{ success: boolean }>;
		youtubeUpload: (opts: {
			filePath: string;
			title: string;
			description?: string;
			privacy: "public" | "unlisted" | "private";
		}) => Promise<{ success: boolean; videoId?: string; url?: string; error?: string }>;
		onYoutubeUploadProgress: (callback: (percent: number) => void) => () => void;

		hudOverlayHide: () => void;
		hudOverlayClose: () => void;
		setHudOverlayIgnoreMouseEvents: (ignore: boolean) => void;
		moveHudOverlayBy: (deltaX: number, deltaY: number) => void;
		setHudOverlaySize: (width: number, height: number) => void;
		showCountdownOverlay: (value: number, runId: number) => Promise<void>;
		setCountdownOverlayValue: (value: number, runId: number) => Promise<void>;
		hideCountdownOverlay: (runId: number) => Promise<void>;
		onCountdownOverlayValue: (callback: (value: number | null) => void) => () => void;
		setMicrophoneExpanded: (expanded: boolean) => void;
		setHasUnsavedChanges: (hasChanges: boolean) => void;
		setWindowTitle: (title: string) => void;
		openWindowForRecording: () => Promise<{
			success: boolean;
			targetWindowId?: number;
			error?: string;
		}>;
		onOpenSourcePicker: (
			callback: (data: { preferredSourceId: string; targetWindowTitle: string }) => void,
		) => () => void;
		setCaptureTargetMode: (
			sourceId: string,
			recording: boolean,
		) => Promise<{ success: boolean; targetId?: number; error?: string }>;
		onCaptureModeChanged: (callback: (data: { recording: boolean }) => void) => () => void;
		onRequestSaveBeforeClose: (callback: () => Promise<boolean> | boolean) => () => void;
		onRequestCloseConfirm: (callback: () => void) => () => void;
		sendCloseConfirmResponse: (choice: "save" | "discard" | "cancel") => void;
		setLocale: (locale: string) => Promise<void>;

		// Recording bar
		showRecordingBar: () => Promise<{ success: boolean }>;
		hideRecordingBar: () => Promise<{ success: boolean }>;
		stopRecordingFromBar: () => Promise<{ success: boolean }>;
		minimizeEditor: () => Promise<{ success: boolean }>;
		restoreEditor: () => Promise<{ success: boolean }>;
		onStopRecordingFromBar: (callback: () => void) => () => void;

		// Webcam preview — floating self-view bubble while the webcam is enabled
		showWebcamPreview: (deviceId?: string) => Promise<{ success: boolean }>;
		hideWebcamPreview: () => Promise<{ success: boolean }>;
		onWebcamPreviewDeviceChanged: (callback: (deviceId: string) => void) => () => void;

		// Updater — electron-updater against GitHub Releases.
		checkForUpdates: (manual?: boolean) => Promise<UpdateEvent>;
		getUpdateStatus: () => Promise<UpdateEvent>;
		dismissUpdate: () => Promise<{ success: boolean }>;
		installUpdate: () => Promise<{ success: boolean }>;
		getUpdateChannel: () => Promise<"latest" | "beta">;
		setUpdateChannel: (
			channel: "latest" | "beta",
		) => Promise<{ success: boolean; channel: "latest" | "beta" }>;
		onUpdateEvent: (callback: (event: UpdateEvent) => void) => () => void;

		/** Fetch a YouTube channel's recent video IDs from the public RSS
		 *  feed. Used by the Chit TV arcade tab to show a scrollable shorts
		 *  list without needing the YouTube Data API. */
		youtubeFetchChannelShorts: (channelHandle: string) => Promise<{
			success: boolean;
			channelId?: string;
			videoIds?: string[];
			error?: string;
		}>;

		// ── AI Creator — a chat with Claude Code or Codex; Guide Studio only shows what it makes ──
		/** Every supported agent CLI at once, so the picker can show both. */
		agentDetect: () => Promise<{
			success: boolean;
			agents?: Record<
				import("./claude-runtime/agents").AgentId,
				import("./claude-runtime/detect").AgentInstallation
			>;
			error?: string;
		}>;
		creatorCreate: (input: {
			agent: import("./claude-runtime/agents").AgentId;
			model?: string;
		}) => Promise<CreatorResult>;
		/** Switch which agent answers next; the other starts its own conversation. */
		creatorSetAgent: (
			sessionId: string,
			input: { agent: import("./claude-runtime/agents").AgentId; model?: string },
		) => Promise<CreatorResult>;
		creatorSend: (
			sessionId: string,
			input: {
				text: string;
				marks?: import("./claude-runtime/create/creatorWorkspace").CreatorMark[];
			},
		) => Promise<CreatorResult>;
		/** Pick files to copy into the conversation's inputs/ folder. */
		creatorAttach: (sessionId: string) => Promise<CreatorResult & { cancelled?: boolean }>;
		creatorRemoveAttachment: (sessionId: string, relPath: string) => Promise<CreatorResult>;
		/** A still of a media file (at a time, for video), as a data URL. */
		creatorFrame: (
			sessionId: string,
			relPath: string,
			atMs?: number,
		) => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
		creatorOpenInEditor: (
			sessionId: string,
			relPath: string,
		) => Promise<{ success: boolean; error?: string }>;
		creatorReveal: (
			sessionId: string,
			relPath?: string,
		) => Promise<{ success: boolean; error?: string }>;
		creatorGet: (sessionId: string) => Promise<CreatorResult>;
		creatorList: () => Promise<{
			success: boolean;
			sessions: import("./claude-runtime/create/creatorSession").CreatorSession[];
		}>;
		creatorCancel: (sessionId: string) => Promise<{ success: boolean }>;
		creatorDiscard: (sessionId: string) => Promise<{ success: boolean }>;
		onCreatorSession: (
			callback: (session: import("./claude-runtime/create/creatorSession").CreatorSession) => void,
		) => () => void;
		onCreatorActivity: (
			callback: (payload: {
				sessionId: string;
				activity: import("./claude-runtime/events").ClaudeActivity;
			}) => void,
		) => () => void;
		onClaudeInsertClip: (
			callback: (payload: { videoPath: string; title: string }) => void,
		) => () => void;

		// Claude edit — Claude edits footage; the editor draws project.json
		claudeEditCreate: (input: {
			/** Edit the video already open in the editor instead of picking files. */
			useEditorVideo?: string;
			format?: "landscape" | "vertical" | "square";
			model?: string;
			title?: string;
		}) => Promise<ClaudeEditResult & { cancelled?: boolean }>;
		claudeEditSend: (
			sessionId: string,
			input: {
				text: string;
				highlights?: import("./claude-runtime/edit/editTurn").EditHighlight[];
			},
		) => Promise<ClaudeEditResult>;
		claudeEditSaveProject: (sessionId: string, project: unknown) => Promise<ClaudeEditResult>;
		/** The raw source frame under a timeline moment, as a data URL. */
		claudeEditFrame: (
			sessionId: string,
			timelineMs: number,
		) => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
		claudeEditGet: (sessionId: string) => Promise<ClaudeEditResult>;
		claudeEditList: () => Promise<{
			success: boolean;
			sessions: import("./claude-runtime/edit/editSession").EditSession[];
		}>;
		claudeEditCancel: (sessionId: string) => Promise<{ success: boolean }>;
		claudeEditDiscard: (sessionId: string) => Promise<{ success: boolean }>;
		onClaudeEditSession: (
			callback: (session: import("./claude-runtime/edit/editSession").EditSession) => void,
		) => () => void;
		onClaudeEditActivity: (
			callback: (payload: {
				sessionId: string;
				activity: import("./claude-runtime/events").ClaudeActivity;
			}) => void,
		) => () => void;

		// Project browser
		getRecentProjects: () => Promise<RecentProject[]>;
		removeRecentProject: (filePath: string) => Promise<{ success: boolean }>;
		onMenuRecentProjects: (callback: () => void) => () => void;

		// Native Capture (unified)
		nativeGetSources: () => Promise<{
			success: boolean;
			sources: import("../src/lib/native/types").CaptureSource[];
			error?: string;
		}>;
		nativeStartCapture: (
			options: import("../src/lib/native/types").CaptureOptions,
		) => Promise<{ success: boolean; error?: string }>;
		nativeStopCapture: () => Promise<{
			success: boolean;
			outputPath?: string;
			error?: string;
		}>;
		nativePauseCapture: () => Promise<{ success: boolean; error?: string }>;
		nativeResumeCapture: () => Promise<{ success: boolean; error?: string }>;
		nativeGetCaptureStatus: () => Promise<{
			success: boolean;
			status?: import("../src/lib/native/types").CaptureStatus;
			error?: string;
		}>;
		nativeGetBackend: () => Promise<{
			success: boolean;
			backend: import("../src/lib/native/types").CaptureBackendId;
			hasNative: boolean;
			error?: string;
		}>;

		// Settings
		getSetting: (key: string) => Promise<string | null>;
		setSetting: (key: string, value: string) => Promise<{ success: boolean }>;

		// Whisper / Captions
		whisperTranscribe: (
			videoPath: string,
			options?: { modelId?: string; language?: string; threads?: number },
		) => Promise<{
			success: boolean;
			captionTrack?: import("../src/lib/ai/types").CaptionTrack;
			error?: string;
		}>;
		whisperModelStatus: (
			modelId: string,
		) => Promise<import("../src/lib/ai/types").WhisperModelStatus>;
		whisperModelDownload: (
			modelId: string,
		) => Promise<{ success: boolean; path?: string; error?: string }>;
		whisperModelDelete: (modelId: string) => Promise<{ success: boolean; error?: string }>;
		whisperAvailable: () => Promise<boolean>;
		onWhisperModelDownloadProgress: (
			callback: (progress: import("../src/lib/ai/types").ModelDownloadProgress) => void,
		) => () => void;

		// AI Demo Recorder
		demoStart: (config: {
			url: string;
			prompt: string;
			maxSteps?: number;
			viewport?: { width: number; height: number };
			headless?: boolean;
		}) => Promise<{
			steps: Array<{
				action: {
					action: string;
					target?: string;
					value?: string;
					narration: string;
					waitMs?: number;
					reasoning?: string;
				};
				timestamp: number;
				screenshotDataUrl?: string;
			}>;
			totalDurationMs: number;
			narrationText: string;
		}>;
		demoStop: () => Promise<{ success: boolean }>;
		demoResume: () => Promise<{ success: boolean }>;
		demoGetStatus: () => Promise<{ running: boolean }>;
		onDemoProgress: (
			callback: (data: {
				step: {
					action: {
						action: string;
						target?: string;
						value?: string;
						narration: string;
						waitMs?: number;
						reasoning?: string;
					};
					timestamp: number;
					screenshotDataUrl?: string;
				};
				stepIndex: number;
			}) => void,
		) => () => void;

		// Token usage tracking for AI runs
		aiTokenUsageReset: () => Promise<{ success: boolean }>;
		aiTokenUsageGet: () => Promise<{
			totalInputTokens: number;
			totalOutputTokens: number;
			totalCalls: number;
			estimatedCostUsd: number;
			byModel: Record<
				string,
				{ calls: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number }
			>;
		}>;

		// ─── Recordly export pipeline IPC stubs ───
		readLocalFile: (filePath: string) => Promise<{
			success: boolean;
			data: ArrayBuffer;
			error?: string;
		}>;
		getLocalMediaUrl: (filePath: string) => Promise<{
			success: boolean;
			url: string;
			error?: string;
		}>;
		generateWallpaperThumbnail: (wallpaperPath: string) => Promise<{
			success: boolean;
			data: string;
			error?: string;
		}>;
		probeNativeVideoMetadata: (videoPath: string) => Promise<{
			success: boolean;
			metadata: {
				width: number;
				height: number;
				durationMs: number;
				frameRate: number;
				codec?: string;
			};
			error?: string;
		}>;
		openExportStream: (options: { tempDir?: string; extension?: string }) => Promise<{
			success: boolean;
			streamId: string;
			tempPath: string;
			error?: string;
		}>;
		writeExportStreamChunk: (
			streamId: string,
			chunk: ArrayBuffer,
			options?: { flush?: boolean },
		) => Promise<{ success: boolean; error?: string }>;
		closeExportStream: (
			streamId: string,
			options?: { discard?: boolean },
		) => Promise<{ success: boolean; tempPath: string; error?: string }>;
		discardExportedTemp: (tempPath: string) => Promise<void>;
		listAssetDirectory: (dirPath: string) => Promise<{
			success: boolean;
			files: string[];
			error?: string;
		}>;
		nativeStaticLayoutExport: (options: unknown) => Promise<unknown>;
		nativeStaticLayoutExportCancel: () => Promise<void>;
		onNativeStaticLayoutExportProgress: (
			callback: (progress: unknown) => void,
		) => (() => void) | undefined;
		nativeVideoExportStart: (options: unknown) => Promise<unknown>;
		nativeVideoExportWriteFrame: (frameData: unknown) => Promise<unknown>;
		nativeVideoExportWriteFrames: (framesData: unknown) => Promise<unknown>;
		nativeVideoExportCancel: () => Promise<void>;
		nativeVideoExportFinish: () => Promise<unknown>;
		muxExportedVideoAudio: (
			videoBuffer: ArrayBuffer,
			audioBuffer: ArrayBuffer,
		) => Promise<{ success: boolean; blob?: Blob; error?: string }>;
		muxExportedVideoAudioFromPath: (
			videoPath: string,
			audioBuffer: ArrayBuffer,
		) => Promise<{ success: boolean; tempPath?: string; error?: string }>;
	};
}

interface RecentProject {
	filePath: string;
	fileName: string;
	lastModified: number;
	fileSize: number;
	metadata?: import("../src/lib/scene-renderer/types").GenerationMetadata;
}

interface ProcessedDesktopSource {
	id: string;
	name: string;
	display_id: string;
	thumbnail: string | null;
	appIcon: string | null;
}

interface CursorTelemetryPoint {
	timeMs: number;
	cx: number;
	cy: number;
	clickType?: "left" | "right" | "double" | "middle";
	cursorType?: "arrow" | "text" | "pointer" | "crosshair" | "hand" | "resize";
}
