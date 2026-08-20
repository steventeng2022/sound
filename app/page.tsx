"use client";

import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";

type Track = { id: string; name: string; blob: Blob; deviceId: string; deviceLabel: string };
type DeviceOption = { deviceId: string; label: string };
type MediaDevicesWithOutput = MediaDevices & {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
};
type SinkAudio = HTMLAudioElement & { setSinkId?: (deviceId: string) => Promise<void> };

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
  const addInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const audioElements = useRef(new Map<string, SinkAudio>());
  const objectUrls = useRef(new Map<string, string>());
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
      setTracks(stored);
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
        setNotice(`${selected.label || "Output"} is ready to use.`);
      } else {
        await enableDevices();
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The output was not selected.");
    } finally { setBusy(false); }
  };

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    const additions = files.map<Track>((file) => ({
      id: crypto.randomUUID(), name: friendlyName(file.name), blob: file, deviceId: "", deviceLabel: "System default",
    }));
    setTracks((current) => [...current, ...additions]);
    await Promise.all(additions.map(storeTrack));
    setNotice(`${additions.length} sound${additions.length === 1 ? "" : "s"} added and saved locally.`);
    event.target.value = "";
  };

  const getTrackUrl = (track: Track) => {
    const existing = objectUrls.current.get(track.id);
    if (existing) return existing;
    const url = URL.createObjectURL(track.blob);
    objectUrls.current.set(track.id, url);
    return url;
  };

  const stopTrack = useCallback((id: string) => {
    const audio = audioElements.current.get(id);
    if (audio) { audio.pause(); audio.currentTime = 0; audioElements.current.delete(id); }
    setPlaying((current) => { const next = new Set(current); next.delete(id); return next; });
  }, []);

  const playTrack = async (track: Track) => {
    stopTrack(track.id);
    try {
      const audio = new Audio(getTrackUrl(track)) as SinkAudio;
      audio.preload = "auto";
      if (track.deviceId && audio.setSinkId) await audio.setSinkId(track.deviceId);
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
    setTracks((current) => current.map((item) => item.id === track.id ? updated : item));
    await storeTrack(updated);
  };

  const stopMic = useCallback(async () => {
    const runtime = micRuntime.current;
    if (!runtime) return;
    runtime.audio.pause();
    runtime.audio.srcObject = null;
    runtime.stream.getTracks().forEach((track) => track.stop());
    await runtime.context.close();
    micRuntime.current = null;
    setMicActive(false);
    setNotice("Live microphone stopped.");
  }, []);

  const startMic = async () => {
    if (micRuntime.current) await stopMic();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: micInput ? { exact: micInput } : undefined,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      const context = new AudioContext({ latencyHint: "interactive" });
      const source = context.createMediaStreamSource(stream);
      const gainNode = context.createGain();
      const destination = context.createMediaStreamDestination();
      gainNode.gain.value = micGain;
      source.connect(gainNode).connect(destination);
      const audio = new Audio() as SinkAudio;
      audio.srcObject = destination.stream;
      audio.autoplay = true;
      if (micOutput && audio.setSinkId) await audio.setSinkId(micOutput);
      await audio.play();
      micRuntime.current = { stream, context, gain: gainNode, audio };
      setMicActive(true);
      setNotice("Microphone is live. Keep it away from the speaker to prevent feedback.");
    } catch (error) {
      await stopMic();
      setNotice(error instanceof Error ? error.message : "Could not start the microphone.");
    }
  };

  const exportBoard = async () => {
    if (!tracks.length) { setNotice("Add at least one sound before saving a board file."); return; }
    setBusy(true);
    setNotice("Packing the board file…");
    try {
      const packed = await Promise.all(tracks.map(async (track) => ({
        id: track.id, name: track.name, deviceLabel: track.deviceLabel, type: track.blob.type, audio: await blobToDataUrl(track.blob),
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
        version: number; tracks: Array<{ id?: string; name: string; deviceLabel?: string; type?: string; audio: string }>;
      };
      if (parsed.version !== 1 || !Array.isArray(parsed.tracks)) throw new Error("Unsupported board file.");
      stopAll();
      await clearStoredTracks();
      const restored = await Promise.all(parsed.tracks.map(async (item) => {
        const blob = await (await fetch(item.audio)).blob();
        const matchingOutput = outputs.find((device) => device.label === item.deviceLabel);
        return { id: item.id || crypto.randomUUID(), name: item.name,
          blob: item.type ? blob.slice(0, blob.size, item.type) : blob,
          deviceId: matchingOutput?.deviceId || "", deviceLabel: item.deviceLabel || "System default" } satisfies Track;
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
          <button onClick={enableDevices} disabled={busy}>Enable devices</button><button onClick={exportBoard} disabled={busy}>Save board</button><button onClick={() => importInputRef.current?.click()} disabled={busy}>Load board</button><button onClick={stopAll}>Stop all</button><button className="danger-text" onClick={clearBoard}>Clear</button>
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
              <div className="card-topline"><span>{String(index + 1).padStart(2, "0")}</span><button aria-label={`Remove ${track.name}`} onClick={() => removeTrack(track)}>×</button></div>
              <button className="play-disc" onClick={() => isPlaying ? stopTrack(track.id) : playTrack(track)} aria-label={`${isPlaying ? "Stop" : "Play"} ${track.name}`}><span>{isPlaying ? "■" : "▶"}</span></button>
              <h3 title={track.name}>{track.name}</h3><div className="route-label"><span>Output</span><span className="route-line" /></div>
              <select value={track.deviceId} onChange={(event) => changeOutput(track, event.target.value)} aria-label={`Output for ${track.name}`}>{outputOptions.map((device) => <option value={device.deviceId} key={`${track.id}-${device.deviceId}`}>{device.label}</option>)}</select>
            </article>;
          })}<button className="add-card" onClick={() => addInputRef.current?.click()}><span>＋</span><strong>Add another sound</strong></button></div>
        )}
      </section>

      <section className={`mic-panel ${micActive ? "live" : ""}`}>
        <div className="mic-copy"><p className="eyebrow">Live input</p><h2><span className="mic-symbol">●</span> Microphone monitor</h2><p>Route a mic to any available output. Bluetooth adds delay; wired audio is best for singing.</p></div>
        <div className="mic-controls">
          <label>Input<select value={micInput} onChange={(event) => setMicInput(event.target.value)} disabled={micActive}><option value="">System default microphone</option>{inputs.map((device) => <option value={device.deviceId} key={device.deviceId}>{device.label}</option>)}</select></label>
          <label>Output<select value={micOutput} onChange={(event) => setMicOutput(event.target.value)} disabled={micActive}>{outputOptions.map((device) => <option value={device.deviceId} key={`mic-${device.deviceId}`}>{device.label}</option>)}</select></label>
          <label className="gain-label">Gain <span>{Math.round(micGain * 100)}%</span><input type="range" min="0" max="1.5" step="0.05" value={micGain} onChange={(event) => setMicGain(Number(event.target.value))} /></label>
          <button className={`mic-button ${micActive ? "active" : ""}`} onClick={micActive ? stopMic : startMic}>{micActive ? "■ Stop mic" : "● Start mic"}</button>
        </div>
      </section>

      <footer><span>RouteBoard</span><p>Files stay in your browser. Nothing is uploaded.</p><span>Chrome / Edge · HTTPS</span></footer>
      <input ref={addInputRef} className="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac" multiple onChange={addFiles} />
      <input ref={importInputRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={importBoard} />
    </main>
  );
}
