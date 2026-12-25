import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../api.ts";
import { Camera, usesNativeCamera } from "../components/Camera.tsx";
import { Icon } from "../components/Icon.tsx";
import { ErrorText, PageHeader } from "../components/ui.tsx";
import { FILTERS, SHAPES } from "../filters.ts";
import type { Crop } from "../filters.ts";
import { useAction } from "../hooks.ts";
import { decode, draw, toJpeg } from "../photo.ts";

const CENTRED: Crop = { cx: 0.5, cy: 0.5, zoom: 1 };
const PREVIEW_EDGE = 900;

export function NewPost() {
  const navigate = useNavigate();
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [camera, setCamera] = useState(false);
  const [stage, setStage] = useState<"edit" | "details">("edit");
  const [shape, setShape] = useState<(typeof SHAPES)[number]>(SHAPES[0]);
  const [crop, setCrop] = useState(CENTRED);
  const [filter, setFilter] = useState("none");
  const [strength, setStrength] = useState(1);
  const [caption, setCaption] = useState("");
  const [location, setLocation] = useState("");
  const [audience, setAudience] = useState("friends");
  const [flash, setFlash] = useState(false);
  const { busy, error, run } = useAction();

  useEffect(() => () => source?.close(), [source]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => navigate("/"), 350);
    return () => clearTimeout(timer);
  }, [flash, navigate]);

  const open = (file: Blob | undefined) => file && run(async () => {
    const bitmap = await decode(file);
    const ratio = bitmap.width / bitmap.height;
    setShape(ratio > 1.2 ? SHAPES[2] : ratio < 0.83 ? SHAPES[1] : SHAPES[0]);
    setCrop(CENTRED);
    setSource(bitmap);
    setCamera(false);
  });

  const share = () => run(async () => {
    const canvas = document.createElement("canvas");
    draw(canvas, source!, shape.width, shape.height, crop, filter, strength);
    await api.share(await toJpeg(canvas), { caption, location, audience, filter: filter === "none" ? "none" : `${filter}@${Math.round(strength * 100)}` });
    setFlash(true);
  });

  if (!source) {
    return (
      <div className="column">
        <PageHeader title="New post" />
        <div className="pick">
          {usesNativeCamera() ? (
            <label className="pick-option"><Icon name="camera" size={34} /><span>Take a photo</span>
              <input type="file" accept="image/*" capture="environment" onChange={(e) => open(e.target.files?.[0])} /></label>
          ) : (
            <button className="pick-option" onClick={() => setCamera(true)}><Icon name="camera" size={34} /><span>Take a photo</span></button>
          )}
          <label className="pick-option"><Icon name="photos" size={34} /><span>Choose a photo</span>
            <input type="file" accept="image/*" onChange={(e) => open(e.target.files?.[0])} /></label>
        </div>
        <ErrorText>{error}</ErrorText>
        {camera && <Camera onPhoto={open} onClose={() => setCamera(false)} />}
      </div>
    );
  }

  const editing = stage === "edit";
  return (
    <div className="column composer">
      <PageHeader title={editing ? "Edit" : "Details"} back={() => (editing ? setSource(null) : setStage("edit"))}
        action={<button className="button primary" disabled={busy || flash} onClick={() => (editing ? setStage("details") : share())}>{editing ? "Next" : busy ? "Sharing" : "Share"}</button>} />
      <Preview source={source} shape={shape} crop={crop} filter={filter} strength={strength} onCrop={editing ? setCrop : undefined} />

      {editing ? (
        <>
          <div className="tool-row">
            <div className="segmented" role="group" aria-label="Shape">
              {SHAPES.map((s) => <button key={s.id} aria-pressed={s === shape} onClick={() => setShape(s)}>{s.label}</button>)}
            </div>
            <label className="slider">Zoom<input type="range" min={1} max={4} step={0.01} value={crop.zoom} onChange={(e) => setCrop({ ...crop, zoom: +e.target.value })} /></label>
          </div>
          <Filters source={source} selected={filter} onSelect={(id) => (setFilter(id), setStrength(1))} />
          {filter !== "none" && <label className="slider">Strength<input type="range" min={0} max={1} step={0.01} value={strength} onChange={(e) => setStrength(+e.target.value)} /></label>}
        </>
      ) : (
        <div className="form">
          <label>Caption<textarea rows={3} maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
          <label>Location<input maxLength={120} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Where was this?" /></label>
          <fieldset><legend>Who can see it</legend>
            <label className="check"><input type="radio" name="audience" checked={audience === "friends"} onChange={() => setAudience("friends")} /> Friends</label>
            <label className="check"><input type="radio" name="audience" checked={audience === "everyone"} onChange={() => setAudience("everyone")} /> Everyone, including in Explore</label>
          </fieldset>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      {flash && <div className="flash" />}
    </div>
  );
}

function Preview({ source, shape, crop, filter, strength, onCrop }: {
  source: ImageBitmap; shape: (typeof SHAPES)[number]; crop: Crop; filter: string; strength: number; onCrop?: (c: Crop) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; crop: Crop } | null>(null);
  const scale = PREVIEW_EDGE / Math.max(shape.width, shape.height);
  const [w, h] = [Math.round(shape.width * scale), Math.round(shape.height * scale)];

  useEffect(() => {
    const frame = requestAnimationFrame(() => draw(canvas.current!, source, w, h, crop, filter, strength));
    return () => cancelAnimationFrame(frame);
  }, [source, w, h, crop, filter, strength]);

  const move = (x: number, y: number) => {
    if (!drag.current || !onCrop) return;
    const box = canvas.current!.getBoundingClientRect();
    const start = drag.current;
    const aspect = shape.width / shape.height;
    const cw = Math.min(source.width, source.height * aspect) / start.crop.zoom;
    const [halfW, halfH] = [cw / source.width / 2, cw / aspect / source.height / 2];
    const limit = (v: number, half: number) => Math.min(Math.max(v, half), 1 - half);
    onCrop({
      zoom: start.crop.zoom,
      cx: limit(start.crop.cx - ((x - start.x) / box.width) * halfW * 2, halfW),
      cy: limit(start.crop.cy - ((y - start.y) / box.height) * halfH * 2, halfH),
    });
  };

  return (
    <canvas ref={canvas} className={`preview ${onCrop ? "draggable" : ""}`} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label="Your photo"
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (drag.current = { x: e.clientX, y: e.clientY, crop }))}
      onPointerMove={(e) => move(e.clientX, e.clientY)}
      onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} />
  );
}

function Filters({ source, selected, onSelect }: { source: ImageBitmap; selected: string; onSelect: (id: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current!.querySelectorAll("canvas").forEach((c, i) => draw(c, source, 144, 144, CENTRED, FILTERS[i]!.id, 1));
  }, [source]);
  return (
    <div className="filters" ref={row} role="group" aria-label="Filters">
      {FILTERS.map((f) => (
        <button key={f.id} aria-pressed={f.id === selected} onClick={() => onSelect(f.id)}><canvas />{f.label}</button>
      ))}
    </div>
  );
}
