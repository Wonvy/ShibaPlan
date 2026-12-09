import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";

export interface CardFoldFlight {
  id: string;
  title: string;
  colId: string;
  startRect: { left: number; top: number; width: number; height: number };
  targetPoint: { x: number; y: number };
}

export const ARCHIVE_CATCH_EVENT = "shibaplan:archive-catch";

export function dispatchArchiveCatch(colId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(ARCHIVE_CATCH_EVENT, { detail: { colId } })
  );
}

const FOLD_VERTICAL_MS = 135;
const FOLD_HORIZONTAL_MS = 105;
const FOLD_TOTAL_MS = FOLD_VERTICAL_MS + FOLD_HORIZONTAL_MS; // 240ms
const FLIGHT_MS = 290;
const TOTAL_MS = FOLD_TOTAL_MS + FLIGHT_MS; // 530ms

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function easeInQuad(t: number): number {
  return t * t;
}

const SingleFoldFlight: React.FC<{
  flight: CardFoldFlight;
  onDone: (id: string) => void;
}> = ({ flight, onDone }) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const packetRef = useRef<HTMLDivElement | null>(null);
  const topFlapRef = useRef<HTMLDivElement | null>(null);
  const topShadeRef = useRef<HTMLDivElement | null>(null);
  const bottomCreaseRef = useRef<HTMLDivElement | null>(null);
  const sideFoldRef = useRef<HTMLDivElement | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    let rafId = 0;
    const startTime = performance.now();
    let catchDispatched = false;

    const { startRect, targetPoint, colId } = flight;
    const halfH = Math.max(24, startRect.height / 2);

    // Start center (after vertical fold, visual packet sits in bottom half of card)
    const p0x = startRect.left + startRect.width / 2;
    const p0y = startRect.top + startRect.height * 0.62;
    const p2x = targetPoint.x;
    const p2y = targetPoint.y;

    // Parabolic apex: flick upward slightly then curve down into bottom-right icon
    const dx = p2x - p0x;
    const dy = p2y - p0y;
    const dist = Math.hypot(dx, dy);
    const arcLift = Math.max(46, Math.min(135, dist * 0.3 + 28));
    const p1x = p0x + dx * 0.42;
    const p1y = Math.min(p0y, p2y) - arcLift;

    const spinDirection = dx >= 0 ? 1 : -1;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const outer = outerRef.current;
      const packet = packetRef.current;
      const topFlap = topFlapRef.current;
      const topShade = topShadeRef.current;
      const bottomCrease = bottomCreaseRef.current;
      const sideFold = sideFoldRef.current;

      if (!outer || !packet || !topFlap) return;

      if (elapsed <= FOLD_VERTICAL_MS) {
        // Phase 1: Top half folds down onto bottom half like a crisp paper sheet
        const p = easeInOutQuad(Math.min(1, elapsed / FOLD_VERTICAL_MS));
        const angle = -172 * p;
        topFlap.style.transform = `rotateX(${angle.toFixed(2)}deg)`;
        if (topShade) {
          topShade.style.opacity = String((p * 0.42).toFixed(3));
        }
        if (bottomCrease) {
          bottomCrease.style.opacity = String((p * 0.55).toFixed(3));
        }
        packet.style.transform = `translate3d(0, 0, 0) scale(1)`;
      } else if (elapsed <= FOLD_TOTAL_MS) {
        // Phase 2: Folded strip creases horizontally into a compact paper packet & lifts slightly
        const p = easeOutCubic(
          Math.min(1, (elapsed - FOLD_VERTICAL_MS) / FOLD_HORIZONTAL_MS)
        );
        topFlap.style.transform = `rotateX(-172deg)`;
        if (topShade) topShade.style.opacity = "0.42";
        if (bottomCrease) bottomCrease.style.opacity = "0.55";
        if (sideFold) {
          sideFold.style.opacity = String((p * 0.85).toFixed(3));
        }

        const scaleX = 1 - p * 0.52;
        const scaleY = 1 - p * 0.14;
        const liftY = -8 * p;
        const rotZ = -9 * spinDirection * p;
        const rotY = -22 * spinDirection * p;
        packet.style.transform = `translate3d(0, ${liftY.toFixed(
          2
        )}px, 0) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(
          2
        )}deg) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;
      } else {
        // Phase 3: Parabolic Bézier toss into the bottom-right archive icon
        const rawT = Math.min(1, (elapsed - FOLD_TOTAL_MS) / FLIGHT_MS);
        const t = easeInOutQuad(rawT);
        const inv = 1 - t;

        const curX = inv * inv * p0x + 2 * inv * t * p1x + t * t * p2x;
        const curY = inv * inv * p0y + 2 * inv * t * p1y + t * t * p2y;

        const tx = curX - p0x;
        const ty = curY - p0y - 8 * (1 - t);

        const shrink = 1 - easeInQuad(rawT) * 0.8;
        const scaleX = 0.48 * shrink;
        const scaleY = 0.86 * shrink;
        const rotZ = (-9 + 215 * t) * spinDirection;
        const rotX = 24 * Math.sin(t * Math.PI);
        const rotY = (-22 + 110 * t) * spinDirection;

        outer.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(
          2
        )}px, 0)`;
        packet.style.transform = `rotateX(${rotX.toFixed(
          2
        )}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(
          2
        )}deg) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;

        if (rawT > 0.82) {
          const fade = 1 - (rawT - 0.82) / 0.18;
          outer.style.opacity = String(Math.max(0, fade).toFixed(3));
        }

        if (!catchDispatched && rawT >= 0.84) {
          catchDispatched = true;
          dispatchArchiveCatch(colId);
        }
      }

      if (elapsed < TOTAL_MS) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        if (!catchDispatched) {
          catchDispatched = true;
          dispatchArchiveCatch(colId);
        }
        onDoneRef.current(flight.id);
      }
    };

    // Guard against zero-height cards
    if (halfH <= 0) {
      dispatchArchiveCatch(colId);
      onDoneRef.current(flight.id);
      return;
    }

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [flight]);

  const { startRect, title } = flight;
  const cardH = Math.max(46, startRect.height);
  const halfH = cardH / 2;

  return (
    <div
      ref={outerRef}
      style={{
        left: startRect.left,
        top: startRect.top,
        width: startRect.width,
        height: cardH,
        perspective: "900px",
        willChange: "transform, opacity",
      }}
      className="pointer-events-none fixed z-[9998]"
    >
      <div
        ref={packetRef}
        style={{
          width: "100%",
          height: "100%",
          transformStyle: "preserve-3d",
          transformOrigin: "center 65%",
          willChange: "transform",
        }}
        className="relative"
      >
        {/* Bottom Paper Half (stationary base that receives the top fold) */}
        <div
          style={{
            top: halfH,
            height: halfH,
          }}
          className="absolute inset-x-0 overflow-hidden rounded-b-md border border-t-0 border-primary/45 bg-card shadow-lg"
        >
          {/* Subtle paper grain & crease shadow */}
          <div
            ref={bottomCreaseRef}
            style={{ opacity: 0 }}
            className="pointer-events-none absolute inset-x-0 top-0 h-3 bg-gradient-to-b from-black/30 to-transparent"
          />
          <div className="flex h-full items-center justify-between px-2.5">
            <span className="h-1.5 w-12 rounded-full bg-muted-foreground/20" />
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary/20 text-primary">
              <Check className="h-2.5 w-2.5 stroke-[3]" />
            </span>
          </div>
          {/* Diagonal folded paper corner sheen when compressed into packet */}
          <div
            ref={sideFoldRef}
            style={{
              opacity: 0,
              background:
                "linear-gradient(135deg, rgba(255,255,255,0.22) 0%, transparent 48%, rgba(0,0,0,0.22) 52%, transparent 100%)",
            }}
            className="pointer-events-none absolute inset-0"
          />
        </div>

        {/* Top Paper Half (hinged at bottom edge, folds forward onto bottom half) */}
        <div
          ref={topFlapRef}
          style={{
            top: 0,
            height: halfH,
            transformOrigin: "bottom center",
            transformStyle: "preserve-3d",
            willChange: "transform",
          }}
          className="absolute inset-x-0"
        >
          {/* Front face of top half */}
          <div
            style={{ backfaceVisibility: "hidden" }}
            className="absolute inset-0 overflow-hidden rounded-t-md border border-b-border/60 border-primary/45 bg-card px-2.5 py-1.5 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border border-primary bg-primary text-primary-foreground">
                <Check className="h-2.5 w-2.5 stroke-[3]" />
              </span>
              <span className="truncate text-[12.5px] font-medium text-foreground line-through opacity-75">
                {title}
              </span>
            </div>
            <div
              ref={topShadeRef}
              style={{ opacity: 0 }}
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 to-black/35"
            />
          </div>

          {/* Back face of top half (visible once folded past 90deg — looks like folded paper back!) */}
          <div
            style={{
              backfaceVisibility: "hidden",
              transform: "rotateX(180deg)",
            }}
            className="absolute inset-0 overflow-hidden rounded-b-md border border-primary/50 bg-surface-elevated shadow-md"
          >
            {/* Paper crease highlight along the fold spine */}
            <div className="h-[2px] w-full bg-gradient-to-r from-primary/20 via-primary/55 to-primary/20" />
            <div className="flex h-full items-center justify-center">
              <span className="h-[1px] w-2/3 bg-border/60" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const CardFoldArchiveOverlay: React.FC<{
  flights: CardFoldFlight[];
  onFinishFlight: (id: string) => void;
}> = ({ flights, onFinishFlight }) => {
  if (flights.length === 0 || typeof document === "undefined") return null;

  return createPortal(
    <>
      {flights.map((flight) => (
        <SingleFoldFlight
          key={flight.id}
          flight={flight}
          onDone={onFinishFlight}
        />
      ))}
    </>,
    document.body
  );
};
