import { useEffect, useRef, useState } from "react";
import { platform } from "../platform.ts";
import { ErrorText, Sheet } from "./ui.tsx";

/** Phones open their own camera through a file input; computers get a live viewfinder. */
export const usesNativeCamera = () => platform.client === "app" || matchMedia("(pointer: coarse)").matches;

export function Camera({ onPhoto, onClose }: { onPhoto: (photo: Blob) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    if (!navigator.mediaDevices) {
      setError("The camera needs a secure (https) connection.");
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } }).then(
      (s) => {
        if (closed) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.current!.srcObject = s;
      },
      (e: DOMException) => setError(e.name === "NotFoundError" ? "No camera was found." : "Camera access was not allowed. You can change this in your browser's site settings."),
    );
    return () => {
      closed = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const shoot = () => {
    const v = video.current!;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    canvas.toBlob((b) => b && onPhoto(b), "image/jpeg", 0.95);
  };

  return (
    <Sheet title="Take a photo" onClose={onClose}>
      {error ? <ErrorText>{error}</ErrorText> : (
        <div className="camera">
          <video ref={video} autoPlay playsInline muted onLoadedMetadata={() => setReady(true)} />
          <button className="shutter" onClick={shoot} disabled={!ready} aria-label="Take photo" />
        </div>
      )}
    </Sheet>
  );
}
