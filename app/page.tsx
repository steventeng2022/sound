"use client";

import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";

type TrackKind = "file" | "url" | "youtube";
type Track = {
  id: string;
  name: string;
  kind?: TrackKind;
  blob?: Blob;
  url?: string;
  youtubeId?: string;
  deviceId: string;
  deviceLabel: string;
};
type DeviceOption = { deviceId: string; label: string };
type MediaDevicesWithOutput = MediaDevices & {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
};
type SinkAudio = HTMLAudioElement & { setSinkId?: (deviceId: string) => Promise<void>; readonly sinkId?: string };

const DB_NAME = "routeboard-browser";
const STORE_NAME = "tracks";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStoredTracks(): Promise<Track[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result as Track[]);
    request.onerror = () => reject(request.error);
  });
}

async function storeTrack(track: Track): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(track);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function deleteStoredTrack(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function clearStoredTracks(): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const friendlyName = (filename: string) => filename.replace(/\.[^/.]+$/, "");

function extractYouTubeId(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] || null;
    if (host === "youtube.com" || host === "music.youtube.com" || host === "m.youtube.com") {
      if (url.searchParams.get("v")) return url.searchParams.get("v");
      const parts = url.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live"].includes(parts[0])) return parts[1] || null;
    }
  } catch { return null; }
  return null;
}

async function applySink(audio: SinkAudio, deviceId: string) {
  if (!deviceId) {
    if (audio.setSinkId) await audio.setSinkId("");
    return;
  }
  if (!audio.setSinkId) throw new Error("This browser cannot switch speakers. Open RouteBoard in current Chrome or Edge.");
  await audio.setSinkId(deviceId);
  if (typeof audio.sinkId === "string" && audio.sinkId !== deviceId) {
    throw new Error("The browser did not switch to the selected speaker. Pair that output and try again.");
  }
}

export default function Home() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [outputs, setOutputs] = useState<DeviceOption[]>([]);
  const [inputs, setInputs] = useState<DeviceOption[]>([]);
  const [playing, setPlaying] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("Add audio to build your board.");
  const [busy, setBusy] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [micInput, setMicInput] = useState("");
  const [micOutput, setMicOutput] = useState("");
  const [micGain, setMicGain] = useState(0.8);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");
  const [activeYouTube, setActiveYouTube] = useState<Track | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const audioElements = useRef(new Map<string, SinkAudio>());
  const objectUrls = useRef(new Map<string, string>());
  const activeYouTubeRef = useRef<Track | null>(null);
  const micRuntime = useRef<{ stream: MediaStream; context: AudioContext; gain: GainNode; audio: SinkAudio } | null>(null);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputDevices = devices.filter((device) => device.kind === "audiooutput" && device.deviceId).map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `Speaker ${index + 1}`,
    }));
    const inputDevices = devices.filter((device) => device.kind === "audioinput" && device.deviceId).map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `Microphone ${index + 1}`,
    }));
    setOutputs(outputDevices);
    setInputs(inputDevices);
    setTracks((current) => current.map((track) => {
      if (!track.deviceLabel || outputDevices.some((device) => device.deviceId === track.deviceId)) return track;
      const replacement = outputDevices.find((device) => device.label === track.deviceLabel);
      return replacement ? { ...track, deviceId: replacement.deviceId } : track;
    }));
  }, []);

  useEffect(() => {
    readStoredTracks().then((stored) => {
      const normalized = stored.map((track) => ({ ...track, kind: (track.kind || "file") as TrackKind }));
      setTracks(normalized);
      if (stored.length) setNotice(`${stored.length} saved sound${stored.length === 1 ? "" : "s"} restored.`);
    }).catch(() => setNotice("Browser storage is unavailable; this session will not be saved."));
    refreshDevices().catch(() => undefined);
    const media = navigator.mediaDevices;
    media?.addEventListener?.("devicechange", refreshDevices);
    const urls = objectUrls.current;
    const players = audioElements.current;
    return () => {
      media?.removeEventListener?.("devicechange", refreshDevices);
      urls.forEach((url) => URL.revokeObjectURL(url));
      players.forEach((audio) => audio.pause());
    };
  }, [refreshDevices]);

  useEffect(() => {
    if (micRuntime.current) micRuntime.current.gain.gain.value = micGain;
  }, [micGain]);

  const enableDevices = async () => {
    setBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      await refreshDevices();
      setNotice("Audio devices unlocked. Choose an output for each sound.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Microphone permission was not granted.");
    } finally { setBusy(false); }
  };

  const pairOutput = async () => {
    setBusy(true);
    try {
      const media = navigator.mediaDevices as MediaDevicesWithOutput;
      if (media.selectAudioOutput) {
        const selected = await media.selectAudioOutput();
        await refreshDevices();
        setOutputs((current) => current.some((item) => item.deviceId === selected.deviceId)
          ? current
          : [...current, { deviceId: selected.deviceId, label: selected.label || "Paired output" }]);
        setNotice(`${selected.label || "Output"} is paired. Select it on a sound card or the microphone.`);
      } else {
        throw new Error("Speaker selection is unavailable here. Open RouteBoard in current Chrome or Edge.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The output was not selected.");
    } finally { setBusy(false); }
  };

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    const additions = files.map<Track>((file) => ({
      id: crypto.randomUUID(), name: friendlyName(file.name), kind: "file", blob: file, deviceId: "", deviceLabel: "System default",
    }));
    setTracks((current) => [...current, ...additions]);
    await Promise.all(additions.map(storeTrack));
    setNotice(`${additions.length} sound${additions.length === 1 ? "" : "s"} added and saved locally.`);
    event.target.value = "";
  };

  const addLink = async () => {
    const value = linkUrl.trim();
    if (!value) { setNotice("Paste a YouTube Music or direct audio link first."); return; }
    let parsed: URL;
    try { parsed = new URL(value); } catch { setNotice("That is not a valid web link."); return; }
    if (!/^https?:$/.test(parsed.protocol)) { setNotice("Only HTTPS or HTTP links are supported."); return; }
    const youtubeId = extractYouTubeId(value);
    const kind: TrackKind = youtubeId ? "youtube" : "url";
    const track: Track = {
      id: crypto.randomUUID(),
      name: linkName.trim() || (youtubeId ? "YouTube Music" : friendlyName(decodeURIComponent(parsed.pathname.split("/").pop() || parsed.hostname))),
      kind,
      url: value,
      youtubeId: youtubeId || undefined,
      deviceId: "",
      deviceLabel: youtubeId ? "System default (YouTube)" : "System default",
    };
    setTracks((current) => [...current, track]);
    await storeTrack(track);
    setLinkUrl(""); setLinkName(""); setShowLinkForm(false);
    setNotice(youtubeId ? "YouTube source added. It plays in the visible YouTube player using the system output." : "Direct audio link added. Choose its output and press Play.");
  };

  const getTrackUrl = (track: Track) => {
    if (track.kind === "url" && track.url) return track.url;
    const existing = objectUrls.current.get(track.id);
    if (existing) return existing;
    if (!track.blob) throw new Error("The saved audio file is unavailable. Add it again.");
    const url = URL.createObjectURL(track.blob);
    objectUrls.current.set(track.id, url);
    return url;
  };

  const stopTrack = useCallback((id: string) => {
    if (activeYouTubeRef.current?.id === id) {
      activeYouTubeRef.current = null;
      setActiveYouTube(null);
    }
    const audio = audioElements.current.get(id);
    if (audio) { audio.pause(); audio.currentTime = 0; audioElements.current.delete(id); }
    setPlaying((current) => { const next = new Set(current); next.delete(id); return next; });
  }, []);

  const playTrack = async (track: Track) => {
    stopTrack(track.id);
    if (track.kind === "youtube" && track.youtubeId) {
      if (activeYouTubeRef.current) stopTrack(activeYouTubeRef.current.id);
      activeYouTubeRef.current = track;
      setActiveYouTube(track);
      setPlaying((current) => new Set(current).add(track.id));
      setNotice(`Playing ${track.name} in YouTube → Windows default output`);
      return;
    }
    try {
      const audio = new Audio(getTrackUrl(track)) as SinkAudio;
      audio.preload = "auto";
      await applySink(audio, track.deviceId);
      audio.onended = () => stopTrack(track.id);
      audio.onerror = () => { stopTrack(track.id); setNotice(`Could not decode ${track.name}. Try MP3, WAV, FLAC, or OGG.`); };
      audioElements.current.set(track.id, audio);
      await audio.play();
      setPlaying((current) => new Set(current).add(track.id));
      setNotice(`Playing ${track.name} → ${track.deviceLabel || "System default"}`);
    } catch (error) {
      stopTrack(track.id);
      setNotice(error instanceof Error ? error.message : "Playback failed.");
    }
  };

  const stopAll = useCallback(() => {
    Array.from(audioElements.current.keys()).forEach(stopTrack);
    if (activeYouTubeRef.current) stopTrack(activeYouTubeRef.current.id);
    setNotice("All sounds stopped.");
  }, [stopTrack]);

  const removeTrack = async (track: Track) => {
    stopTrack(track.id);
    const url = objectUrls.current.get(track.id);
    if (url) URL.revokeObjectURL(url);
    objectUrls.current.delete(track.id);
    setTracks((current) => current.filter((item) => item.id !== track.id));
    await deleteStoredTrack(track.id);
    setNotice(`${track.name} removed.`);
  };

  const changeOutput = async (track: Track, deviceId: string) => {
    const device = outputs.find((item) => item.deviceId === deviceId);
    const updated = { ...track, deviceId, deviceLabel: device?.label || "System default" };
    try {
      const activeAudio = audioElements.current.get(track.id);
      if (activeAudio) await applySink(activeAudio, deviceId);
      setTracks((current) => current.map((item) => item.id === track.id ? updated : item));
      await storeTrack(updated);
      setNotice(activeAudio
        ? `${track.name} switched to ${updated.deviceLabel}.`
        : `${updated.deviceLabel} selected for ${track.name}. Press Play to test it.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The speaker could not be selected.");
    }
  };

  const stopMic = useCallback(async (announce = true) => {
    const runtime = micRuntime.current;
    if (!runtime) return;
    runtime.audio.pause();
    runtime.audio.srcObject = null;
    runtime.stream.getTracks().forEach((track) => track.stop());
    await runtime.context.close();
    micRuntime.current = null;
    setMicActive(false);
    if (announce) setNotice("Live microphone stopped.");
  }, []);

  const startMic = async (inputId = micInput, outputId = micOutput) => {
    if (micRuntime.current) await stopMic(false);
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let audio: SinkAudio | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: inputId ? { exact: inputId } : undefined,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      context = new AudioContext({ latencyHint: "interactive" });
      if (context.state === "suspended") await context.resume();
      const source = context.createMediaStreamSource(stream);
      const gainNode = context.createGain();
      const destination = context.createMediaStreamDestination();
      gainNode.gain.value = micGain;
      source.connect(gainNode).connect(destination);
      audio = new Audio() as SinkAudio;
      audio.srcObject = destination.stream;
      audio.autoplay = true;
      await applySink(audio, outputId);
      await audio.play();
      micRuntime.current = { stream, context, gain: gainNode, audio };
      setMicActive(true);
      const inputName = inputs.find((item) => item.deviceId === inputId)?.label || "System default microphone";
      const outputName = outputs.find((item) => item.deviceId === outputId)?.label || "System default";
      setNotice(`Microphone is live: ${inputName} → ${outputName}. Keep it away from the speaker.`);
    } catch (error) {
      audio?.pause();
      if (audio) audio.srcObject = null;
      stream?.getTracks().forEach((track) => track.stop());
      if (context && context.state !== "closed") await context.close();
      micRuntime.current = null;
      setMicActive(false);
      setNotice(error instanceof Error ? error.message : "Could not start the microphone.");
    }
  };

  const changeMicInput = async (deviceId: string) => {
    setMicInput(deviceId);
    if (micActive) await startMic(deviceId, micOutput);
    else setNotice(`${inputs.find((item) => item.deviceId === deviceId)?.label || "System default microphone"} selected. Press Start mic to test it.`);
  };

  const changeMicOutput = async (deviceId: string) => {
    try {
      if (micRuntime.current) await applySink(micRuntime.current.audio, deviceId);
      setMicOutput(deviceId);
      const label = outputs.find((item) => item.deviceId === deviceId)?.label || "System default";
      setNotice(micRuntime.current ? `Live microphone switched to ${label}.` : `${label} selected for the microphone. Press Start mic to test it.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The microphone output could not be switched.");
    }
  };

  const exportBoard = async () => {
    if (!tracks.length) { setNotice("Add at least one sound before saving a board file."); return; }
    setBusy(true);
    setNotice("Packing the board file…");
    try {
      const packed = await Promise.all(tracks.map(async (track) => ({
        id: track.id,
        name: track.name,
        kind: track.kind || "file",
        url: track.url,
        youtubeId: track.youtubeId,
        deviceLabel: track.deviceLabel,
        type: track.blob?.type,
        audio: track.blob ? await blobToDataUrl(track.blob) : undefined,
      })));
      const blob = new Blob([JSON.stringify({ version: 1, tracks: packed })], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = "routeboard-sounds.json"; anchor.click();
      URL.revokeObjectURL(url);
      setNotice("Board file saved to Downloads.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the board file.");
    } finally { setBusy(false); }
  };

  const importBoard = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const parsed = JSON.parse(await file.text()) as {
        version: number; tracks: Array<{ id?: string; name: string; kind?: TrackKind; url?: string; youtubeId?: string; deviceLabel?: string; type?: string; audio?: string }>;
      };
      if (parsed.version !== 1 || !Array.isArray(parsed.tracks)) throw new Error("Unsupported board file.");
      stopAll();
      await clearStoredTracks();
      const restored = await Promise.all(parsed.tracks.map(async (item) => {
        const blob = item.audio ? await (await fetch(item.audio)).blob() : undefined;
        const matchingOutput = outputs.find((device) => device.label === item.deviceLabel);
        return { id: item.id || crypto.randomUUID(), name: item.name, kind: item.kind || "file", url: item.url, youtubeId: item.youtubeId,
          blob: blob && item.type ? blob.slice(0, blob.size, item.type) : blob,
          deviceId: matchingOutput?.deviceId || "", deviceLabel: item.deviceLabel || (item.kind === "youtube" ? "System default (YouTube)" : "System default") } satisfies Track;
      }));
      await Promise.all(restored.map(storeTrack));
      setTracks(restored);
      setNotice(`${restored.length} sound${restored.length === 1 ? "" : "s"} loaded.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load that board file.");
    } finally { setBusy(false); event.target.value = ""; }
  };

  const clearBoard = async () => {
    if (!tracks.length || !window.confirm("Remove every sound from this browser?")) return;
    stopAll();
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.current.clear();
    await clearStoredTracks();
    setTracks([]);
    setNotice("Board cleared.");
  };

  const outputOptions = [{ deviceId: "", label: "System default" }, ...outputs];
  const supportsRouting = typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="RouteBoard home"><span className="brand-mark"><i /><i /><i /><i /></span><span>RouteBoard</span></a>
        <div className="header-actions">
          <span className={`support-pill ${supportsRouting ? "ok" : "warn"}`}><span className="status-dot" /> {supportsRouting ? "Device routing ready" : "Use Chrome or Edge"}</span>
          <button className="button ghost" onClick={pairOutput} disabled={busy}>Pair output</button>
          <button className="button link-button" onClick={() => setShowLinkForm(true)} disabled={busy}>＋ Add link</button>
          <button className="button primary" onClick={() => addInputRef.current?.click()} disabled={busy}>＋ Add audio</button>
        </div>
      </header>

      <section className="hero" id="top">
        <div><p className="eyebrow">Browser audio router</p><h1>Every sound.<br /><em>Exactly where it belongs.</em></h1><p className="hero-copy">Build a live soundboard, send each track to its own speaker or headset, and route a microphone—all from one browser tab.</p></div>
        <div className="hero-meter" aria-hidden="true">{Array.from({ length: 36 }, (_, index) => <span key={index} style={{ "--level": `${22 + ((index * 37) % 78)}%` } as React.CSSProperties} />)}</div>
      </section>

      <section className="control-strip" aria-label="Board controls">
        <div className="notice"><span className="pulse" /><span>{notice}</span></div>
        <div className="board-actions">
          <button onClick={enableDevices} disabled={busy}>Unlock microphones</button><button onClick={exportBoard} disabled={busy}>Save board</button><button onClick={() => importInputRef.current?.click()} disabled={busy}>Load board</button><button onClick={stopAll}>Stop all</button><button className="danger-text" onClick={clearBoard}>Clear</button>
        </div>
      </section>

      <section className="workspace">
        <div className="section-heading"><div><p className="eyebrow">Soundboard</p><h2>Your sounds <span>{tracks.length.toString().padStart(2, "0")}</span></h2></div><p>Each card has its own destination.</p></div>
        {tracks.length === 0 ? (
          <button className="empty-state" onClick={() => addInputRef.current?.click()}><span className="empty-icon">＋</span><strong>Drop in your first sound</strong><small>MP3, WAV, FLAC, OGG, M4A</small></button>
        ) : (
          <div className="sound-grid">{tracks.map((track, index) => {
            const isPlaying = playing.has(track.id);
            return <article className={`sound-card ${isPlaying ? "is-playing" : ""}`} key={track.id}>
              <div className="card-topline"><span>{String(index + 1).padStart(2, "0")} · {track.kind === "youtube" ? "YOUTUBE" : track.kind === "url" ? "LINK" : "FILE"}</span><button aria-label={`Remove ${track.name}`} onClick={() => removeTrack(track)}>×</button></div>
              <button className="play-disc" onClick={() => isPlaying ? stopTrack(track.id) : playTrack(track)} aria-label={`${isPlaying ? "Stop" : "Play"} ${track.name}`}><span>{isPlaying ? "■" : "▶"}</span></button>
              <h3 title={track.name}>{track.name}</h3><div className="route-label"><span>Output</span><span className="route-line" /></div>
              <select value={track.kind === "youtube" ? "" : track.deviceId} disabled={track.kind === "youtube"} onChange={(event) => changeOutput(track, event.target.value)} aria-label={`Output for ${track.name}`}>
                {track.kind === "youtube" ? <option value="">System default (YouTube player)</option> : outputOptions.map((device) => <option value={device.deviceId} key={`${track.id}-${device.deviceId}`}>{device.label}</option>)}
              </select>
            </article>;
          })}<button className="add-card" onClick={() => addInputRef.current?.click()}><span>＋</span><strong>Add another sound</strong></button></div>
        )}
      </section>

      <section className={`mic-panel ${micActive ? "live" : ""}`}>
        <div className="mic-copy"><p className="eyebrow">Live input</p><h2><span className="mic-symbol">●</span> Microphone monitor</h2><p>Route a mic to any available output. Bluetooth adds delay; wired audio is best for singing.</p></div>
        <div className="mic-controls">
          <label>Input<select value={micInput} onChange={(event) => void changeMicInput(event.target.value)}><option value="">System default microphone</option>{inputs.map((device) => <option value={device.deviceId} key={device.deviceId}>{device.label}</option>)}</select></label>
          <label>Output<select value={micOutput} onChange={(event) => void changeMicOutput(event.target.value)}>{outputOptions.map((device) => <option value={device.deviceId} key={`mic-${device.deviceId}`}>{device.label}</option>)}</select></label>
          <label className="gain-label">Gain <span>{Math.round(micGain * 100)}%</span><input type="range" min="0" max="1.5" step="0.05" value={micGain} onChange={(event) => setMicGain(Number(event.target.value))} /></label>
          <button className={`mic-button ${micActive ? "active" : ""}`} onClick={() => void (micActive ? stopMic() : startMic())}>{micActive ? "■ Stop mic" : "● Start mic"}</button>
        </div>
      </section>

      {activeYouTube?.youtubeId && <aside className="youtube-dock" aria-label={`YouTube player for ${activeYouTube.name}`}>
        <div><strong>{activeYouTube.name}</strong><span>System default output</span><button onClick={() => stopTrack(activeYouTube.id)} aria-label="Close YouTube player">×</button></div>
        <iframe
          title={`YouTube player for ${activeYouTube.name}`}
          src={`https://www.youtube.com/embed/${encodeURIComponent(activeYouTube.youtubeId)}?autoplay=1&playsinline=1&origin=${encodeURIComponent(window.location.origin)}`}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </aside>}

      {showLinkForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setShowLinkForm(false); }}>
        <form className="link-modal" onSubmit={(event) => { event.preventDefault(); void addLink(); }} role="dialog" aria-modal="true" aria-labelledby="link-title">
          <div className="modal-heading"><div><p className="eyebrow">New source</p><h2 id="link-title">Add a music link</h2></div><button type="button" onClick={() => setShowLinkForm(false)} aria-label="Close">×</button></div>
          <label>Link<input autoFocus type="url" value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="YouTube Music or direct MP3/WAV URL" required /></label>
          <label>Name <span>optional</span><input value={linkName} onChange={(event) => setLinkName(event.target.value)} placeholder="My song" /></label>
          <p className="link-note"><strong>YouTube:</strong> plays in the official visible player using the system default output. Direct audio links can be routed to a selected device.</p>
          <div className="modal-actions"><button type="button" onClick={() => setShowLinkForm(false)}>Cancel</button><button className="button primary" type="submit">Add source</button></div>
        </form>
      </div>}

      <footer><span>RouteBoard</span><p>Local files stay in your browser. Linked media is loaded from its provider.</p><span>Chrome / Edge · HTTPS</span></footer>
      <input ref={addInputRef} className="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac" multiple onChange={addFiles} />
      <input ref={importInputRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={importBoard} />
    </main>
  );
}
