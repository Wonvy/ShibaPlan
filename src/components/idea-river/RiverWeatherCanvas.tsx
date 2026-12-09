import React, { useEffect, useRef } from "react";
import { IdeaWeather, ThemeMode, WeatherKind } from "../../types";

interface RiverWeatherCanvasProps {
  /** Container element that holds both this canvas and floating [data-idea-pill] cards */
  containerRef: React.RefObject<HTMLDivElement | null>;
  weather: IdeaWeather | null;
  theme: ThemeMode;
  enabled: boolean;
}

interface ColliderRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface RainDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  alpha: number;
  width: number;
}

interface SplashDroplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
}

interface SurfaceRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface SnowFlake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  swayPhase: number;
  swaySpeed: number;
  swayAmp: number;
}

interface CloudPuff {
  x: number;
  y: number;
  rx: number;
  ry: number;
  vx: number;
  alpha: number;
  layer: number;
}

interface MistMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
}

interface StarSpec {
  xFrac: number;
  yFrac: number;
  radius: number;
  baseAlpha: number;
  phase: number;
  speed: number;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  life: number;
  maxLife: number;
}

interface ThemeWeatherPalette {
  rainRgb: string;
  splashRgb: string;
  snowRgb: string;
  snowRimRgb: string;
  cloudRgb: string;
  cloudShadowRgb: string;
  fogRgb: string;
  sunRgb: string;
  moteRgb: string;
  starRgb: string;
  flashRgb: string;
  alphaScale: number;
}

function getPalette(theme: ThemeMode): ThemeWeatherPalette {
  if (theme === "dark") {
    return {
      rainRgb: "178, 206, 238",
      splashRgb: "202, 226, 252",
      snowRgb: "235, 243, 255",
      snowRimRgb: "160, 190, 230",
      cloudRgb: "184, 200, 224",
      cloudShadowRgb: "120, 140, 175",
      fogRgb: "188, 202, 222",
      sunRgb: "253, 224, 152",
      moteRgb: "254, 236, 178",
      starRgb: "226, 236, 255",
      flashRgb: "212, 226, 255",
      alphaScale: 1.0,
    };
  }
  if (theme === "paper") {
    return {
      rainRgb: "88, 110, 134",
      splashRgb: "78, 102, 128",
      snowRgb: "255, 253, 247",
      snowRimRgb: "142, 132, 118",
      cloudRgb: "255, 252, 244",
      cloudShadowRgb: "124, 112, 98",
      fogRgb: "250, 245, 234",
      sunRgb: "228, 172, 76",
      moteRgb: "182, 132, 54",
      starRgb: "86, 98, 132",
      flashRgb: "255, 252, 240",
      alphaScale: 1.05,
    };
  }
  // light
  return {
    rainRgb: "82, 118, 168",
    splashRgb: "74, 112, 166",
    snowRgb: "255, 255, 255",
    snowRimRgb: "132, 164, 204",
    cloudRgb: "148, 168, 196",
    cloudShadowRgb: "110, 132, 164",
    fogRgb: "160, 176, 198",
    sunRgb: "242, 186, 86",
    moteRgb: "208, 148, 56",
    starRgb: "94, 112, 162",
    flashRgb: "230, 240, 255",
    alphaScale: 1.0,
  };
}

function isHeavyRain(weather: IdeaWeather): boolean {
  if (weather.kind === "storm") return true;
  const label = weather.label || "";
  return label.includes("大") || label.includes("暴") || label.includes("中");
}

/**
 * Subtle, real-time ambient weather background for IdeaRiver.
 * Particles physically collide with and bounce/splash off floating [data-idea-pill] cards.
 */
export const RiverWeatherCanvas: React.FC<RiverWeatherCanvasProps> = ({
  containerRef,
  weather,
  theme,
  enabled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const weatherRef = useRef<IdeaWeather | null>(weather);
  weatherRef.current = weather;
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  const weatherKind: WeatherKind | null = weather?.kind ?? null;
  const weatherLabel = weather?.label ?? "";

  useEffect(() => {
    if (!enabled || !weatherKind) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = container.clientWidth || 1;
    let height = container.clientHeight || 1;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(1, container.clientWidth);
      height = Math.max(1, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(resize)
        : null;
    ro?.observe(container);

    // ---- Particle pools ----
    const curWeather: IdeaWeather = weatherRef.current ?? {
      kind: weatherKind,
      label: weatherLabel,
    };
    const heavy = isHeavyRain(curWeather);
    const isNight = () => {
      const h = new Date().getHours();
      return h >= 20 || h <= 4;
    };

    const raindrops: RainDrop[] = [];
    const splashes: SplashDroplet[] = [];
    const ripples: SurfaceRipple[] = [];
    const snowflakes: SnowFlake[] = [];
    const clouds: CloudPuff[] = [];
    const motes: MistMote[] = [];
    const stars: StarSpec[] = [];
    let shootingStar: ShootingStar | null = null;
    let nextShootingAt = performance.now() + 5000 + Math.random() * 8000;
    let flashAlpha = 0;
    let nextFlashAt = performance.now() + 4500 + Math.random() * 7500;

    const spawnRaindrop = (randomY: boolean): RainDrop => {
      const speedBase = heavy ? 310 : 210;
      const speedJitter = heavy ? 110 : 85;
      const vy = speedBase + Math.random() * speedJitter;
      const windAngle = heavy ? -0.22 : -0.14;
      return {
        x: Math.random() * (width + 90) - 20,
        y: randomY ? Math.random() * height : -10 - Math.random() * 40,
        vx: vy * windAngle + (Math.random() - 0.5) * 8,
        vy,
        len: (heavy ? 12 : 8) + Math.random() * (heavy ? 9 : 6),
        alpha: (heavy ? 0.22 : 0.16) + Math.random() * (heavy ? 0.16 : 0.14),
        width: heavy ? 1.15 : 0.9,
      };
    };

    const spawnRainSplash = (
      x: number,
      y: number,
      onCard: boolean,
      baseAlpha: number
    ) => {
      if (splashes.length > 140) return;
      const count = onCard
        ? 2 + Math.floor(Math.random() * 3) // 2-4 crisp bounce droplets off card!
        : 1 + Math.floor(Math.random() * 2);
      for (let i = 0; i < count; i++) {
        const spreadAngle =
          -Math.PI * (0.16 + Math.random() * 0.68); // upward fan
        const speed = (onCard ? 46 : 30) + Math.random() * (onCard ? 54 : 32);
        splashes.push({
          x: x + (Math.random() - 0.5) * 3,
          y: y - 0.5,
          vx: Math.cos(spreadAngle) * speed,
          vy: Math.sin(spreadAngle) * speed,
          radius: (onCard ? 1.1 : 0.85) + Math.random() * 0.8,
          alpha: Math.min(0.62, baseAlpha * (onCard ? 1.75 : 1.2)),
          life: 0,
          maxLife: (onCard ? 0.34 : 0.24) + Math.random() * 0.18,
          gravity: onCard ? 280 : 240,
        });
      }
      if (ripples.length < 48) {
        ripples.push({
          x,
          y,
          radius: 1.2,
          maxRadius: (onCard ? 9 : 7) + Math.random() * 5,
          alpha: Math.min(0.45, baseAlpha * (onCard ? 1.5 : 1.0)),
          life: 0,
          maxLife: 0.32 + Math.random() * 0.14,
        });
      }
    };

    const spawnSnowflake = (randomY: boolean): SnowFlake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -6 - Math.random() * 24,
      vx: -6 + Math.random() * 14,
      vy: 18 + Math.random() * 24,
      radius: 1.4 + Math.random() * 2.1,
      alpha: 0.32 + Math.random() * 0.32,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 1.1 + Math.random() * 1.4,
      swayAmp: 10 + Math.random() * 14,
    });

    const spawnSnowBounce = (x: number, y: number, baseAlpha: number) => {
      if (splashes.length > 90) return;
      const count = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < count; i++) {
        splashes.push({
          x: x + (Math.random() - 0.5) * 4,
          y: y - 1,
          vx: (Math.random() - 0.5) * 28,
          vy: -(14 + Math.random() * 22),
          radius: 0.85 + Math.random() * 0.65,
          alpha: Math.min(0.6, baseAlpha * 1.15),
          life: 0,
          maxLife: 0.42 + Math.random() * 0.25,
          gravity: 55,
        });
      }
      if (ripples.length < 36) {
        ripples.push({
          x,
          y,
          radius: 1,
          maxRadius: 6 + Math.random() * 4,
          alpha: baseAlpha * 0.7,
          life: 0,
          maxLife: 0.45,
        });
      }
    };

    const spawnCloud = (randomX: boolean): CloudPuff => {
      const rx = 55 + Math.random() * 95;
      const ry = 18 + Math.random() * 24;
      return {
        x: randomX ? Math.random() * (width + rx * 2) - rx : -rx * 1.2,
        y: 16 + Math.random() * Math.max(20, height * 0.68),
        rx,
        ry,
        vx: 4 + Math.random() * 8,
        alpha: 0.14 + Math.random() * 0.14,
        layer: Math.random() < 0.5 ? 0 : 1,
      };
    };

    const spawnMote = (randomPos: boolean): MistMote => ({
      x: randomPos ? Math.random() * width : -8,
      y: Math.random() * height,
      vx: 6 + Math.random() * 10,
      vy: (Math.random() - 0.5) * 5,
      radius: 1.0 + Math.random() * 1.6,
      alpha: 0.16 + Math.random() * 0.2,
      phase: Math.random() * Math.PI * 2,
    });

    // Seed initial particles according to weather kind
    const areaFactor = Math.max(0.6, Math.min(2.2, width / 960));
    if (weatherKind === "rain" || weatherKind === "storm") {
      const targetDrops = Math.round((heavy ? 54 : 32) * areaFactor);
      for (let i = 0; i < targetDrops; i++) {
        raindrops.push(spawnRaindrop(true));
      }
      // Subtle soft cloud wisps overhead in rain/storm
      const cloudCount = Math.round(4 * areaFactor);
      for (let i = 0; i < cloudCount; i++) {
        const c = spawnCloud(true);
        c.y = 8 + Math.random() * Math.max(18, height * 0.28);
        c.alpha *= 0.65;
        clouds.push(c);
      }
    } else if (weatherKind === "snow") {
      const targetFlakes = Math.round(34 * areaFactor);
      for (let i = 0; i < targetFlakes; i++) {
        snowflakes.push(spawnSnowflake(true));
      }
    } else if (weatherKind === "cloudy") {
      const cloudCount = Math.round(7 * areaFactor);
      for (let i = 0; i < cloudCount; i++) {
        clouds.push(spawnCloud(true));
      }
      const moteCount = Math.round(14 * areaFactor);
      for (let i = 0; i < moteCount; i++) {
        motes.push(spawnMote(true));
      }
    } else if (weatherKind === "fog") {
      const bandCount = Math.round(8 * areaFactor);
      for (let i = 0; i < bandCount; i++) {
        const c = spawnCloud(true);
        c.rx = 110 + Math.random() * 150;
        c.ry = 24 + Math.random() * 30;
        c.y = Math.random() * height;
        c.vx = 3 + Math.random() * 5;
        clouds.push(c);
      }
      const moteCount = Math.round(16 * areaFactor);
      for (let i = 0; i < moteCount; i++) {
        motes.push(spawnMote(true));
      }
    } else if (weatherKind === "clear") {
      const starCount = Math.round(28 * areaFactor);
      for (let i = 0; i < starCount; i++) {
        stars.push({
          xFrac: Math.random(),
          yFrac: 0.08 + Math.random() * 0.84,
          radius: 0.7 + Math.random() * 1.15,
          baseAlpha: 0.16 + Math.random() * 0.3,
          phase: Math.random() * Math.PI * 2,
          speed: 0.8 + Math.random() * 1.6,
        });
      }
      const moteCount = Math.round(18 * areaFactor);
      for (let i = 0; i < moteCount; i++) {
        motes.push(spawnMote(true));
      }
    }

    // ---- Collider sampling (throttled ~20Hz so zero layout thrash) ----
    let colliders: ColliderRect[] = [];
    let lastColliderSample = 0;
    const sampleColliders = (now: number) => {
      if (now - lastColliderSample < 48) return;
      lastColliderSample = now;
      const cRect = container.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) {
        colliders = [];
        return;
      }
      const nodes = container.querySelectorAll(
        '[data-idea-pill="true"], [data-inline-composer="true"]'
      );
      const next: ColliderRect[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const r = nodes[i].getBoundingClientRect();
        if (r.right < cRect.left || r.left > cRect.right) continue;
        if (r.bottom < cRect.top || r.top > cRect.bottom) continue;
        next.push({
          left: r.left - cRect.left + 4,
          right: r.right - cRect.left - 4,
          top: r.top - cRect.top,
          bottom: r.bottom - cRect.top,
        });
      }
      colliders = next;
    };

    let rafId = 0;
    let lastTime = performance.now();

    const drawSoftCloud = (
      c: CloudPuff,
      rgb: string,
      shadowRgb: string,
      aScale: number
    ) => {
      const alpha = c.alpha * aScale * (themeRef.current === "paper" ? 1.15 : 0.45);
      const grad = ctx.createRadialGradient(
        c.x,
        c.y,
        c.ry * 0.15,
        c.x,
        c.y,
        c.rx
      );
      grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(${rgb}, ${(alpha * 0.52).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${shadowRgb}, 0)`);

      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(1, c.ry / c.rx);
      ctx.beginPath();
      ctx.arc(0, 0, c.rx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    };

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.visibilityState !== "visible") {
        lastTime = now;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      sampleColliders(now);
      const pal = getPalette(themeRef.current);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // ---- 1. Subtle overhead clouds / fog wash ----
      if (clouds.length > 0) {
        const rgb = weatherKind === "fog" ? pal.fogRgb : pal.cloudRgb;
        for (const c of clouds) {
          c.x += c.vx * dt;
          if (c.x - c.rx > width + 20) {
            c.x = -c.rx - 10;
            c.y =
              weatherKind === "rain" || weatherKind === "storm"
                ? 8 + Math.random() * Math.max(18, height * 0.28)
                : 14 + Math.random() * Math.max(20, height * 0.72);
          }
          drawSoftCloud(c, rgb, pal.cloudShadowRgb, pal.alphaScale);
        }
      }

      // ---- 2. Storm distant soft lightning glow ----
      if (weatherKind === "storm") {
        if (now >= nextFlashAt) {
          flashAlpha = 0.09 + Math.random() * 0.06;
          nextFlashAt = now + 5500 + Math.random() * 9000;
        }
        if (flashAlpha > 0.002) {
          ctx.fillStyle = `rgba(${pal.flashRgb}, ${flashAlpha.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
          flashAlpha *= Math.pow(0.04, dt);
        }
      }

      // ---- 3. Clear sky (subtle sunbeams or twinkling stars) ----
      if (weatherKind === "clear") {
        const night = isNight();
        if (night) {
          for (const s of stars) {
            const twinkle =
              0.55 + 0.45 * Math.sin((now / 1000) * s.speed + s.phase);
            const a = s.baseAlpha * twinkle * pal.alphaScale;
            ctx.beginPath();
            ctx.arc(s.xFrac * width, s.yFrac * height, s.radius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${pal.starRgb}, ${a.toFixed(3)})`;
            ctx.fill();
          }

          if (!shootingStar && now >= nextShootingAt) {
            shootingStar = {
              x: width * (0.25 + Math.random() * 0.65),
              y: height * (0.06 + Math.random() * 0.25),
              vx: -(180 + Math.random() * 90),
              vy: 55 + Math.random() * 40,
              len: 36 + Math.random() * 24,
              life: 0,
              maxLife: 0.65,
            };
            nextShootingAt = now + 8000 + Math.random() * 12000;
          }
          if (shootingStar) {
            shootingStar.x += shootingStar.vx * dt;
            shootingStar.y += shootingStar.vy * dt;
            shootingStar.life += dt;
            const p = shootingStar.life / shootingStar.maxLife;
            if (p >= 1) {
              shootingStar = null;
            } else {
              const a = Math.sin(p * Math.PI) * 0.34;
              const norm = Math.hypot(shootingStar.vx, shootingStar.vy) || 1;
              const tx = shootingStar.x - (shootingStar.vx / norm) * shootingStar.len;
              const ty = shootingStar.y - (shootingStar.vy / norm) * shootingStar.len;
              const g = ctx.createLinearGradient(
                shootingStar.x,
                shootingStar.y,
                tx,
                ty
              );
              g.addColorStop(0, `rgba(${pal.starRgb}, ${a.toFixed(3)})`);
              g.addColorStop(1, `rgba(${pal.starRgb}, 0)`);
              ctx.strokeStyle = g;
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(shootingStar.x, shootingStar.y);
              ctx.lineTo(tx, ty);
              ctx.stroke();
            }
          }
        } else {
          // Daytime soft sun glow in top-right corner
          const sunR = Math.max(width * 0.28, height * 1.15);
          const sunGrad = ctx.createRadialGradient(
            width * 0.88,
            -height * 0.15,
            8,
            width * 0.88,
            -height * 0.15,
            sunR
          );
          const peak = themeRef.current === "dark" ? 0.065 : 0.11;
          sunGrad.addColorStop(0, `rgba(${pal.sunRgb}, ${peak})`);
          sunGrad.addColorStop(0.5, `rgba(${pal.sunRgb}, ${(peak * 0.35).toFixed(3)})`);
          sunGrad.addColorStop(1, `rgba(${pal.sunRgb}, 0)`);
          ctx.fillStyle = sunGrad;
          ctx.fillRect(0, 0, width, height);
        }
      }

      // ---- 4. Floating sunlit / mist motes (gently deflected by floating cards) ----
      if (motes.length > 0 && !(weatherKind === "clear" && isNight())) {
        const moteColor =
          weatherKind === "clear" ? pal.moteRgb : pal.cloudRgb;
        for (const m of motes) {
          m.x += m.vx * dt;
          m.y += (m.vy + Math.sin(now / 1400 + m.phase) * 4) * dt;

          // Gently eddy upward/outward when brushing a floating idea card
          for (let j = 0; j < colliders.length; j++) {
            const c = colliders[j];
            if (
              m.x >= c.left - 4 &&
              m.x <= c.right + 4 &&
              m.y >= c.top - 3 &&
              m.y <= c.bottom + 3
            ) {
              m.vy = m.y < (c.top + c.bottom) / 2 ? -14 : 14;
              m.y += m.vy * dt * 2;
              break;
            }
          }
          m.vy *= 0.96;

          if (m.x > width + 10) {
            m.x = -8;
            m.y = Math.random() * height;
          }
          if (m.y < -8) m.y = height + 6;
          if (m.y > height + 8) m.y = -6;

          const shimmer = 0.65 + 0.35 * Math.sin(now / 900 + m.phase);
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${moteColor}, ${(
            m.alpha *
            shimmer *
            pal.alphaScale
          ).toFixed(3)})`;
          ctx.fill();
        }
      }

      // ---- 5. Raindrops with card-top collision & splash bounce ----
      if (raindrops.length > 0) {
        ctx.lineCap = "round";
        for (let i = 0; i < raindrops.length; i++) {
          const d = raindrops[i];
          const prevX = d.x;
          const prevY = d.y;
          d.x += d.vx * dt;
          d.y += d.vy * dt;

          let hit = false;
          // Check collision against the top surface of floating idea cards
          for (let j = 0; j < colliders.length; j++) {
            const c = colliders[j];
            if (d.x >= c.left && d.x <= c.right) {
              if (prevY <= c.top + 3 && d.y >= c.top) {
                spawnRainSplash(d.x, c.top, true, d.alpha);
                raindrops[i] = spawnRaindrop(false);
                hit = true;
                break;
              }
            }
          }
          if (hit) continue;

          // Floor splash at bottom of river
          if (d.y >= height - 2) {
            if (Math.random() < 0.65) {
              spawnRainSplash(d.x, height - 2, false, d.alpha * 0.85);
            }
            raindrops[i] = spawnRaindrop(false);
            continue;
          }

          if (d.x < -30 || d.x > width + 30) {
            raindrops[i] = spawnRaindrop(false);
            continue;
          }

          const speed = Math.hypot(d.vx, d.vy) || 1;
          const tailX = d.x - (d.vx / speed) * d.len;
          const tailY = d.y - (d.vy / speed) * d.len;

          // Keep segment tidy above any card below it
          const grad = ctx.createLinearGradient(tailX, tailY, d.x, d.y);
          grad.addColorStop(0, `rgba(${pal.rainRgb}, 0)`);
          grad.addColorStop(
            1,
            `rgba(${pal.rainRgb}, ${(d.alpha * pal.alphaScale).toFixed(3)})`
          );

          ctx.strokeStyle = grad;
          ctx.lineWidth = d.width;
          ctx.beginPath();
          ctx.moveTo(prevX === d.x ? tailX : tailX, tailY);
          ctx.lineTo(d.x, d.y);
          ctx.stroke();
        }
      }

      // ---- 6. Snowflakes with gentle card-top bounce/melt ----
      if (snowflakes.length > 0) {
        for (let i = 0; i < snowflakes.length; i++) {
          const f = snowflakes[i];
          const prevY = f.y;
          const sway =
            Math.sin((now / 1000) * f.swaySpeed + f.swayPhase) * f.swayAmp;
          f.x += (f.vx + sway) * dt;
          f.y += f.vy * dt;

          let hit = false;
          for (let j = 0; j < colliders.length; j++) {
            const c = colliders[j];
            if (f.x >= c.left && f.x <= c.right) {
              if (prevY <= c.top + 2 && f.y >= c.top) {
                spawnSnowBounce(f.x, c.top, f.alpha);
                snowflakes[i] = spawnSnowflake(false);
                hit = true;
                break;
              }
            }
          }
          if (hit) continue;

          if (f.y > height + 6 || f.x < -12 || f.x > width + 12) {
            snowflakes[i] = spawnSnowflake(false);
            continue;
          }

          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${pal.snowRgb}, ${(
            f.alpha * pal.alphaScale
          ).toFixed(3)})`;
          ctx.fill();
          if (themeRef.current !== "dark") {
            ctx.strokeStyle = `rgba(${pal.snowRimRgb}, ${(
              f.alpha * 0.4
            ).toFixed(3)})`;
            ctx.lineWidth = 0.6;
            ctx.stroke();
          }
        }
      }

      // ---- 7. Expanding micro-ripples on card tops & river floor ----
      if (ripples.length > 0) {
        const rippleRgb =
          weatherKind === "snow" ? pal.snowRgb : pal.splashRgb;
        for (let i = ripples.length - 1; i >= 0; i--) {
          const r = ripples[i];
          r.life += dt;
          const p = r.life / r.maxLife;
          if (p >= 1) {
            ripples.splice(i, 1);
            continue;
          }
          const ease = 1 - (1 - p) * (1 - p);
          const rx = r.radius + (r.maxRadius - r.radius) * ease;
          const ry = rx * 0.28;
          const a = r.alpha * (1 - p) * pal.alphaScale;

          ctx.beginPath();
          ctx.ellipse(r.x, r.y, rx, ry, 0, Math.PI, Math.PI * 2);
          ctx.strokeStyle = `rgba(${rippleRgb}, ${a.toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }
      }

      // ---- 8. Bouncing splash droplets arcing off card tops ----
      if (splashes.length > 0) {
        const dropRgb =
          weatherKind === "snow" ? pal.snowRgb : pal.splashRgb;
        for (let i = splashes.length - 1; i >= 0; i--) {
          const s = splashes[i];
          s.life += dt;
          const p = s.life / s.maxLife;
          if (p >= 1) {
            splashes.splice(i, 1);
            continue;
          }
          s.vy += s.gravity * dt;
          s.x += s.vx * dt;
          s.y += s.vy * dt;

          const a = s.alpha * (1 - p * p) * pal.alphaScale;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.radius * (1 - p * 0.35), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${dropRgb}, ${a.toFixed(3)})`;
          ctx.fill();
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [enabled, weatherKind, weatherLabel, containerRef]);

  if (!enabled || !weatherKind) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[1] block h-full w-full"
    />
  );
};
