import { isBackdrop } from "./containerParts";
import { TvSignature } from "./TvSignature";
import { FOOT_STRIP } from "./signature";
import { GalleryStage } from "./GalleryStage";
import { BoardElements } from "./BoardElements";
import { elementData } from "./elementContent";
import { HolyEndMinutesContext } from "./holyEnd";
import { useBriefly } from "@/hooks/useBriefly";
import { IllustratedStage } from "./TvIllustrated";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { jerusalemWeekday } from "@community/lib/minyan-time";
import { formatTime, type Zmanim } from "@community/lib/zmanim";
import type { Settings } from "@community/lib/data";
import { BOX_SHAPE_CUTS, CORNER_SHAPE, logoCut, type BoxShapeCut, type TvConfig } from "./config";
import { layerVars } from "./layerCss";
import { MedallionStage } from "./TvMedallion";
import { BoardPreviewContext } from "./useDayCycle";
import { BoardEditContext, makeBoardEdit, useBoardEdit } from "./boardEdit";
import { dafYomi } from "./learning";
import { backdropUrl } from "./backdrops";
import { getTheme, themeStyle } from "./themes";
import { SlideView } from "./TvSlides";
import { OverflowContext } from "./overflowContext";
import { ClockFace, DashboardStage, DashboardStrip, SplitSide } from "./TvLayouts";
import { ClockContext } from "./clockContext";
import { boardFramePieces, boardFrameVars, pieceHandles } from "./boardFrame";
import { TvShapes } from "./TvShapes";
import { holyNow, holyOccasionOn, type BoardData, type BoardSlide } from "./useBoardData";
import { checkClock } from "./clock";
import { OccasionCard } from "./OccasionCard";
import { occasionPagesNow } from "./occasions";
import { findDesign } from "./designs";
import { zmanimFor } from "@community/lib/minyan-time";
import { ALERT_ICONS, alertLookVars, currentZmanAlert, stagedZmanAlerts, describeMinutes, formatCountdown } from "./zmanAlerts";
import { DeadlineContext } from './DeadlineContext';
import karovimLogo from "./assets/karovim-logo.png";
import "./tv.css";
import { HebrewDayContext, hebrewDayAt, useHebrewDay } from "./hebrewDay";

/**
 * The board, as a pure function of its props. It owns no timers and no data
 * fetching, which is what lets the admin site render the very same component
 * in a preview frame, driven either by its own controls or by the state a
 * real TV reports.
 */

export interface TvBoardProps {
  data: BoardData;
  config: TvConfig;
  now: Date;
  zmanim: Zmanim;
  slides: BoardSlide[];
  index: number;
  /** Increments on every slide start; moves the background (burn-in guard). */
  cycle: number;
  /** 0..1 through the current slide; updated with the once-a-second clock. */
  progress: number;
  paused: boolean;
  /** Admin editor: mark editable elements (data-edit) for click-to-edit. */
  editing?: boolean;
  /** Drawn in the editor's preview, not on a screen (BoardPreviewContext). */
  preview?: boolean;
  /** Anything to layer on top: remote-control toasts, help, pairing code. */
  overlay?: ReactNode;
  className?: string;
}

/** Background positions stepped through, one per slide change (see tv.css). */
const DRIFT = [
  "translate3d(-4%, -3%, 0)",
  "translate3d(3%, 2%, 0)",
  "translate3d(-2%, 4%, 0)",
  "translate3d(4%, -2%, 0)",
  "translate3d(0%, 0%, 0)",
];

export function TvBoard({ data, config, now, zmanim, slides, index, cycle, progress, paused, overlay, className, editing = false, preview = false }: TvBoardProps) {
  const edit = useMemo(() => makeBoardEdit(config, editing), [config, editing]);
  const overflow = useMemo(
    () => ({ mode: config.overflow.mode, speed: config.overflow.speed, still: editing }),
    [config.overflow.mode, config.overflow.speed, editing],
  );
  // The synagogue's setting, shared with the website; the board's own copy only as a fallback.
  const holyEndMinutes = data.settings?.shabbat_end_minutes ?? config.shabbat.endMinutesAfterSunset;
  const pauseChip = usePauseChip(paused);
  const slide = slides[Math.min(index, slides.length - 1)];
  // Slide bodies only need minute precision; handing them the per-second
  // clock would re-render every panel every second on a weak TV CPU.
  const minuteStamp = Math.floor(now.getTime() / 60_000);
  const minuteNow = useMemo(() => new Date(minuteStamp * 60_000), [minuteStamp]);
  const style = useMemo(
    () =>
      themeStyle({
        theme: config.theme,
        customThemes: config.customThemes,
        overrides: config.themeOverrides,
        font: config.font,
        textScale: config.textScale,
        // Embedded portable textures can exceed CSS custom-property token limits.
        // Compositions render their background as an image element below the masks.
        backgroundImage: config.screenLayout === 'composition' ? null : backdropUrl(config.backgroundImage),
        backgroundGradient: config.backgroundGradient,
        backgroundOverlay: config.backgroundOverlay,
        backgroundDim: config.backgroundDim,
      }),
    [
      config.theme,
      config.customThemes,
      config.themeOverrides,
      config.font,
      config.textScale,
      config.backgroundImage,
      config.screenLayout,
      config.backgroundGradient,
      config.backgroundOverlay,
      config.backgroundDim,
    ],
  );
  // The admin's own corner settings, when they overrule the skin.
  const frame = useMemo(() => {
    const { shape, top, bottom } = config.frame;
    const vars: Record<string, string> = {};
    if (shape !== "auto") vars["--frame-shape"] = CORNER_SHAPE[shape];
    if (top !== null) vars["--frame-top"] = `calc(var(--u) * ${top})`;
    if (bottom !== null) vars["--frame-bottom"] = `calc(var(--u) * ${bottom})`;
    // A radius can only show on a panel that is not cut to a silhouette, so
    // asking for one drops the skin's clip path (see tv.css).
    let classes =
      (shape !== "auto" ? " has-frame-shape" : "") +
      (shape === "arch" ? " has-frame-arch" : "") +
      (BOX_SHAPE_CUTS.includes(shape as BoxShapeCut) ? ` has-shape-${shape}` : "") +
      (top !== null || bottom !== null ? " has-frame-radius" : "");

    // The air around the panels, when the admin sets it instead of the layout.
    for (const [edge, value] of Object.entries(config.spacing)) {
      if (value === null) continue;
      vars[`--space-${edge}`] = `calc(var(--u) * ${value})`;
      classes += ` has-space-${edge}`;
    }
    // Set as an inline variable so it beats whatever a skin chose, and left
    // out entirely when the admin has not asked - which is how the skin keeps
    // its own answer.
    if (config.tracking !== null) vars["--tv-tracking"] = `${config.tracking}em`;
    // The background's adjustments and every frame's dress (layers.ts).
    const layers = layerVars(config.backgroundTune, config.frameStyle);
    return { vars: { ...vars, ...layers.vars }, classes: classes + layers.classes };
  }, [config.frame, config.spacing, config.tracking, config.backgroundTune, config.frameStyle]);
  const tint = config.backgroundTune.tint;

  // An occasion's card on the whole board: drawn over it, like a picture -
  // unless the occasion wears a board of parts (a ראש חודש kit, say): that
  // board is its screen, with the day's name, the times and the additions to
  // the prayers in its own places. The card over it hid the kit entirely, so
  // a kit picked for an occasion changed nothing that could be seen.
  const occasionSlide = slide?.kind === "occasion" ? slide : null;
  // A screen of pictures (galleries.ts): over the whole board, the page beneath not drawn at all.
  const gallerySlide = slide?.kind === "gallery" ? slide : null;
  // Its own design only: a board that is a kit every day keeps the card on its occasions.
  const occasionKit =
    Boolean(occasionSlide) &&
    config.screenLayout === "composition" &&
    config.elements.length > 0 &&
    [occasionSlide!.page.main, ...occasionSlide!.page.with].some(
      (a) => findDesign(config, a.occasion.design)?.values.screenLayout === "composition",
    );
  const occasionStage = occasionKit ? null : occasionSlide;
  // On Shabbat and festivals the screen already shows its times: no countdowns or pop-ups.
  const shabbatNowOn = holyOccasionOn(slides);
  const holyToday = shabbatNowOn || holyNow(config, data, now);
  // A line along the bottom of the ordinary screens, for the occasion that asked for one.
  const zmanimOn = useCallback((d: Date) => zmanimFor(d, data.settings), [data.settings]);
  const minuteKey = Math.floor(now.getTime() / 60_000);
  // The day's date, name and parasha, each turning at its own time (hebrewDay.ts), for every part of the board.
  const hebrewDay = useMemo(
    () => hebrewDayAt(now, zmanim, holyEndMinutes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [minuteKey, zmanim, holyEndMinutes],
  );
  const bannerPage = useMemo(() => {
    if (!checkClock(now).trusted) return null;
    const { pages } = occasionPagesNow(config, data.settings, now, zmanimOn);
    return pages.find((p) => [p.main, ...p.with].some((a) => a.occasion.banner)) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, data.settings, minuteKey, zmanimOn]);
  const endMinutes = data.settings?.shabbat_end_minutes ?? config.shabbat.endMinutesAfterSunset;
  /**
   * A board built in the composer: the composer decides which screens and
   * what is on them, and the layout decides how each one is drawn.
   *
   * The first version of this made the layout choice "step aside" for a
   * composed board, which treated the painted board and the full board as
   * rival arrangements of content. They are looks. And stepping aside meant
   * switching them off: a gabbai who had saved screens and then moved the
   * painted board's sliders - brightness, hue, stone, frames - saw nothing
   * change on the preview or on the wall, because nothing was drawing them.
   * Reported from תורה ואהבתה.
   *
   * The merged looks read their content from a slide list, so they are handed
   * the content of the screen that is up now rather than the list of screens.
   * A screen with nothing those looks have a place for - only the daf yomi,
   * say - is drawn as an ordinary composed screen instead of as an empty
   * painting.
   */
  const composed = slide?.kind === "composed" ? slide : null;
  // An occasion's screen with blocks beside its card is drawn as a composed screen.
  const occasionScreen = Boolean(composed?.parts.some((p) => p.slide?.kind === "occasion"));
  // The occasion's line along the bottom, when it is up: the countdown goes
  // into it rather than under it - both stood centred at the foot of the
  // board, and הושענא רבה covered "הדלקת נרות בעוד" (אהל אברהם, 2.10.2026).
  const bannerShown = !occasionSlide && Boolean(bannerPage) && !occasionScreen;
  /**
   * The bars of the screen up now: the composer's "שם בית הכנסת", "שעון" and
   * "שורת הפרשה והנרות" switches. Saved on every screen from the start and
   * read by nothing, so turning them off changed nothing anywhere. A board
   * with no screens, and an occasion's own screens, keep all three.
   */
  const bars = useMemo(() => {
    const on = (b: string) => !composed || composed.screen.blocks.some((x) => x.block === b);
    return { header: on("header"), clock: on("clock"), footer: on("footer"), logo: on("logo"), ticker: on("ticker") };
  }, [composed, occasionScreen]);
  const screenSlides = composed
    ? composed.parts.flatMap((p) => (p.slide ? [p.slide] : []))
    : slides;
  const mergedLook =
    config.screenLayout === "illustrated" || config.screenLayout === "dashboard" || config.screenLayout === "medallion" || config.screenLayout === "composition";
  // The medallion draws any screen - what it has frames of its own for, and a
  // frame for anything else ticked; the painted board and the full board only
  // a screen with the prayers or the zmanim on it.
  const screenFitsLook =
    !composed ||
    config.screenLayout === "composition" ||
    config.screenLayout === "medallion" ||
    (!occasionScreen && composed.parts.some((p) => p.block === "prayers" || p.block === "zmanim"));
  // An occasion's screen always takes the whole stage, whatever the layout.
  const layout = occasionKit
    ? "composition"
    : occasionStage
    ? "rotate"
    : composed && !(mergedLook && screenFitsLook)
      ? "rotate"
      : config.screenLayout;
  const dashboard = layout === "dashboard";
  // A painted board draws its own header, clock and bottom line.
  const illustrated = layout === "illustrated";
  // The medallion draws its own header too: the clock, the day and the date are its frames.
  const medallion = layout === "medallion";
  const composition = layout === "composition";
  const ownHeader = illustrated || medallion || composition;
  const alert = holyToday ? null : currentZmanAlert(now, zmanim, config.alerts, jerusalemWeekday(now) === 5);
  // How the reminders look (config.alerts.look): variables the card, the panel and the strip read.
  const alertIcon = ALERT_ICONS[config.alerts.look.icon];
  const alertVars = useMemo(() => alertLookVars(config.alerts.look), [config.alerts.look]);

  // On Shabbat and Yom Tov no telephone and no code to call it (the gabbai of אפי קפיטל, 17.12.2026): the card is off, and its strip with it.
  // On Shabbat and Yom Tov no telephone and no countdowns - by the calendar too, on a festival with no screen of its own.
  const ownSignature = useMemo(() => (holyToday ? { ...config.signature, card: false } : config.signature), [holyToday, config.signature]);
  // A page with a place of its own for the rabbi's card (rabbiCard) carries no floating card, and makes no room for one.
  const cardInPage = useMemo(() => !gallerySlide && config.elements.some((e) => e.binding === "rabbiCard" && !e.hidden), [config.elements, gallerySlide]);
  // The card in a strip along the foot: the parts of the page drawn a little shorter above it (signature.ts FOOT_STRIP).
  const strip = composition && !cardInPage && ownSignature.enabled && ownSignature.card && ownSignature.cardPlace === "strip";
  // The strip wears the page's own picture - its foot, as it is painted - not a colour of its own (the gabbai, 7.12.2026).
  const stripBackdrop = useMemo(() => {
    if (!strip) return null;
    const wall = config.elements.find((e) => isBackdrop(e) && !e.hidden && e.image);
    return wall?.image ?? backdropUrl(config.backgroundImage) ?? null;
  }, [strip, config.elements, config.backgroundImage]);
  const signature = useMemo(
    () => (cardInPage || strip ? { ...ownSignature, card: false } : ownSignature),
    [cardInPage, strip, ownSignature],
  );

  return (
    <HolyEndMinutesContext.Provider value={holyEndMinutes}>
    <HebrewDayContext.Provider value={hebrewDay}>
    <DeadlineContext.Provider value={holyToday ? [] : stagedZmanAlerts(now,zmanim,config.alerts,jerusalemWeekday(now)===5)}>
    <BoardEditContext.Provider value={edit}>
    <BoardPreviewContext.Provider value={preview}>
      <OverflowContext.Provider value={overflow}>
    <div className={`tv-frame${className ? ` ${className}` : ""}`}>
      <div
        className={`tv-root is-layout-${layout}${
          // A frame for the whole board: room is made for it (tv.css, .tv-board-frame).
          config.boardFrame
            ? ` has-board-frame is-board-frame-${config.boardFrame} is-bf-sides-${config.boardFrameTune.sides}`
            : ""
        }${
          // A light board is a different contrast problem from a dark one,
          // and some things that read on navy vanish on parchment.
          getTheme(config.theme, config.customThemes).light ? " is-light" : ""
        }${config.backgroundImage ? " has-bg-image" : ""}${
          // What has passed in the colour of the rest (TvConfig.keepPast, tv.css).
          config.keepPast ? " keeps-past" : ""
        }${
          config.backgroundImage && config.backgroundOverlay ? " has-bg-overlay" : ""
        }${
          config.backgroundGradient ? " has-bg-gradient" : ""
        }${frame.classes}`}
        style={{
          ...style,
          ...frame.vars,
          ...alertVars,
          ...(config.boardFrame ? boardFrameVars(config.boardFrameTune) : {}),
          // A picture frame of the shul's own (checked when the board was read).
          ...(config.boardFrame === "picture" && config.boardFrameImage ? { "--bf-image": `url("${config.boardFrameImage}")` } : {}),
        }}
        data-title-style={config.titleStyle !== "plain" ? config.titleStyle : undefined}
        {...edit.attr("board.background")}
      >
        <div className="tv-bg" aria-hidden style={{ transform: DRIFT[cycle % DRIFT.length] }}>
          {config.screenLayout === 'composition' && config.backgroundImage && <img data-composition-background src={backdropUrl(config.backgroundImage) ?? undefined} alt="" style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover'}} />}
          {/* A colour over the background that keeps its light and shade. */}
          {tint && (
            <div className="tv-bg-tint" style={{ background: tint, opacity: config.backgroundTune.tintStrength }} />
          )}
        </div>
        {config.boardFrame && (
          <div className={`tv-board-frame${editing ? " is-editing" : ""}`} data-frame={config.boardFrame} aria-hidden>
            {boardFramePieces(config.boardFrame, config.boardFrameTune.sides).map((piece) => (
              <i key={piece} className={piece}>
                {/* Editing by hand: grab it to move, its edges to stretch it (TvPreview). */}
                {editing && pieceHandles(piece).map((h) => <b key={h} className="tv-bf-handle" data-bf-handle={h} />)}
              </i>
            ))}
          </div>
        )}
        <TvShapes />
        {/* Only a board with free elements draws them, or works out their content:
            the zmanim, parasha and daf of every element would otherwise be
            recomputed on each tick of a box that has none. */}
        {config.elements.length > 0 && !gallerySlide && (config.screenLayout !== 'composition' || composition) && <BoardElements elements={config.elements} signature={signature} foot={strip ? FOOT_STRIP : 0} data={elementData(screenSlides, now, {config: holyToday ? { ...config, signature: ownSignature } : config, name:data.settings?.name ?? 'בית הכנסת', zmanim, zmanimOn, endMinutes})} />}
        {!ownHeader && (bars.header || bars.clock || (bars.logo && config.logos.length > 0)) && (
          <TvHeader
            settings={data.settings}
            now={now}
            config={config}
            clock={!dashboard && bars.clock}
            brand={bars.header}
            logos={bars.logo}
          />
        )}

        <main className="tv-stage">
          {!data.anyLoaded ? (
            <div className="tv-centered">
              <div className="tv-centered-title">
                {data.sync.status === "offline" ? "אין חיבור לרשת" : "טוען נתונים…"}
              </div>
              <p className="tv-centered-note">
                {data.sync.status === "offline"
                  ? "המסך ינסה להתחבר שוב אוטומטית. ברגע שהחיבור יחזור, הנתונים יוצגו."
                  : "מתחבר לשרת בית הכנסת."}
              </p>
            </div>
          ) : composition ? null : illustrated ? (
            <IllustratedStage
              illustration={config.illustration}
              customIllustrations={config.customIllustrations}
              look={config.illustratedStyle}
              slides={screenSlides}
              now={minuteNow}
              zmanim={zmanim}
              settings={data.settings}
              shabbatEndMinutes={holyEndMinutes}
            />
          ) : medallion ? (
            <MedallionStage
              slides={screenSlides}
              parts={composed?.parts}
              grid={composed?.screen.grid}
              now={minuteNow}
              zmanim={zmanim}
              settings={data.settings}
              shabbatEndMinutes={holyEndMinutes}
              rowsPerFrame={config.illustratedStyle.rows}
              bars={bars}
              logos={bars.logo ? config.logos.map((l) => ({ id: l.id, name: l.name, src: logoCut(l, getTheme(config.theme, config.customThemes).light) })) : []}
            />
          ) : dashboard ? (
            <ClockContext.Provider value={now}>
              <MemoDashboard slides={screenSlides} now={minuteNow} zmanim={zmanim} index={index} clockStyle={config.clockStyle} countdown={config.countdown.enabled} />
            </ClockContext.Provider>
          ) : layout === "split" ? (
            <div className="tv-split">
              <SplitSide slides={slides} now={minuteNow} zmanim={zmanim} />
              <div className="tv-split-main">
                {slide && <MemoSlideView key={`${slide.id}#${cycle}`} slide={slide} now={minuteNow} zmanim={zmanim} paused={paused} />}
              </div>
            </div>
          ) : (
            slide && (
              <MemoSlideView key={`${slide.id}#${cycle}`} slide={slide} now={minuteNow} zmanim={zmanim} paused={paused} />
            )
          )}
        </main>

        {dashboard && <DashboardStrip now={minuteNow} extra={config.ticker.enabled ? config.ticker.text : ""} />}

        {/* On, written, and on this screen (the composer's "כתובית רצה"). */}
        {!dashboard && !ownHeader && bars.ticker && config.ticker.enabled && config.ticker.text.trim() && (
          <div className="tv-ticker" {...edit.attr("ticker")}>
            <span
              className="tv-ticker-text"
              style={{ animationDuration: `${Math.max(18, config.ticker.text.length * 0.32)}s` }}
            >
              {config.ticker.text}
            </span>
          </div>
        )}

        <footer className="tv-footer">
          {edit.hidden("footer.dots") || !bars.footer || occasionStage || dashboard || ownHeader ? (
            <span />
          ) : (
            <div className="tv-footer-slides" {...edit.attr("footer.dots")}>
              <div className="tv-dots">
                {slides.map((s, i) => (
                  <span key={s.id + i} className={`tv-dot${i === index ? " is-active" : ""}`} />
                ))}
              </div>
              <div className="tv-progress">
                <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />
              </div>
            </div>
          )}

          {alert && (!alert.stage || alert.stage === "strip") && !alert.popup && !bannerShown && (
            <div className="tv-alert-chip">
              {alertIcon && <span className="tv-alert-chip-icon">{alertIcon}</span>}
              {alert.label} בעוד <b>{formatCountdown(alert.secondsLeft)}</b>
            </div>
          )}

          {!edit.hidden("footer.status") && bars.footer && <SyncStatus data={data} now={now} />}
        </footer>

        {/* A board of parts has no footer for the small strip: it stands at the foot of the board -
            beside the rabbi's card when that has a strip there, never over its telephone (17.12.2026). */}
        {composition && alert && (!alert.stage || alert.stage === "strip") && !alert.popup && !bannerShown && (
          <div className={`tv-alert-chip is-floating${strip ? " is-beside" : ""}`} data-testid="floating-deadline" style={strip ? { bottom: `${FOOT_STRIP / 2}%` } : undefined}>
            {alertIcon && <span className="tv-alert-chip-icon">{alertIcon}</span>}
            {alert.label} בעוד <b>{formatCountdown(alert.secondsLeft)}</b>
          </div>
        )}

        {alert?.popup && (
          <div className="tv-alert-backdrop" data-testid="board-deadline" data-event={alert.event}
            data-position={config.alerts.look.position} data-dim={config.alerts.look.dim}>
            <div className="tv-alert-card" role="alert" data-shape={config.alerts.look.shape}>
              {alertIcon && <div className="tv-alert-icon">{alertIcon}</div>}
              <div className="tv-alert-title">{alert.label}</div>
              <div className="tv-alert-countdown">{formatCountdown(alert.secondsLeft)}</div>
              <div className="tv-alert-sub">
                {describeMinutes(alert.secondsLeft)} · בשעה {formatTime(alert.at)}
              </div>
            </div>
          </div>
        )}

        {/*
          An occasion on the whole board, or its line along the bottom of an
          ordinary screen. Drawn here rather than by the app, so the admin's
          preview shows exactly what the wall will.
        */}
        {occasionStage ? (
          <OccasionCard
            page={occasionStage.page}
            mode="stage"
            now={now}
            settings={occasionStage.settings}
            endMinutes={occasionStage.endMinutes}
            zmanimFor={zmanimOn}
            schedules={occasionStage.schedules}
          />
        ) : (
          bannerPage &&
          !occasionSlide &&
          !occasionScreen && (
            <OccasionCard
              page={bannerPage}
              mode="banner"
              now={now}
              settings={data.settings}
              endMinutes={endMinutes}
              zmanimFor={zmanimOn}
              aside={
                alert &&
                (!alert.stage || alert.stage === "strip") && !alert.popup && (
                  <span className="tv-event-banner-time tv-event-banner-countdown" data-testid="banner-countdown">
                    {alertIcon} {alert.label} בעוד <b>{formatCountdown(alert.secondsLeft)}</b>
                  </span>
                )
              }
            />
          )
        )}

        {gallerySlide && <GalleryStage key={`${gallerySlide.id}#${cycle}`} gallery={gallerySlide.gallery} foot={strip ? FOOT_STRIP : 0} paused={paused} corner={config.signature.enabled && (config.signature.bsd || Boolean(config.signature.logo))} />}

        {/* בס״ד, the logo and the rabbi's card: on every page, over whatever it is (signature.ts). */}
        <TvSignature signature={ownSignature} cardInPage={cardInPage} strip={strip} backdrop={stripBackdrop} />

        {pauseChip && <div className="tv-paused">{pauseChip === "paused" ? "⏸ מושהה" : "▶ ממשיך"}</div>}
        {overlay}
      </div>
    </div>
      </OverflowContext.Provider>
    </BoardPreviewContext.Provider>
    </BoardEditContext.Provider>
    </DeadlineContext.Provider>
    </HebrewDayContext.Provider>
    </HolyEndMinutesContext.Provider>
  );
}

const MemoSlideView = memo(SlideView);
const MemoDashboard = memo(DashboardStage);

/** How long the pause / resume icon stays up before it hides itself. */
const PAUSE_CHIP_MS = 3000;

/**
 * The pause icon appears only when the state changes - "⏸ מושהה" on pause,
 * "▶ ממשיך" on resume - and hides after 3 s, so a paused board is not
 * covered by a permanent badge. (A board that loads already paused shows it
 * once, too.) The stopped progress bar still shows that it is paused.
 */
function usePauseChip(paused: boolean): "paused" | "resumed" | null {
  const [chip, setChip] = useState<"paused" | "resumed" | null>(null);
  const first = useRef(true);
  useEffect(() => {
    const initial = first.current;
    first.current = false;
    // Only a change says so: a board that starts paused (the editor's preview, drawn again with every layout) does not.
    if (initial) return;
    setChip(paused ? "paused" : "resumed");
    const id = window.setTimeout(() => setChip(null), PAUSE_CHIP_MS);
    return () => window.clearTimeout(id);
  }, [paused]);
  return chip;
}

function TvHeader({
  settings,
  now,
  config,
  clock = true,
  brand = true,
  logos = true,
}: {
  settings: Settings | null;
  now: Date;
  config: TvConfig;
  clock?: boolean;
  /** The name, the logos, the date and the ribbon; off leaves only the clock. */
  brand?: boolean;
  /** The board's own logos (config.logos), by the screen's "לוגואים" switch. */
  logos?: boolean;
}) {
  // Which cut of a logo to use. A board can be parchment or navy,
  // and a wordmark that reads on one is invisible on the other.
  const light = getTheme(config.theme, config.customThemes).light;
  // The board's day (hebrewDay.ts), worked out where its zmanim are.
  const hebrewDay = useHebrewDay(now);
  const day = useMemo(
    () => ({ hebrew: hebrewDay.hebrew, parasha: hebrewDay.parasha, weekday: hebrewDay.weekday, daf: dafYomi(now)?.label ?? null }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hebrewDay.key],
  );

  const gregorian = now.toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" });
  const weekday = day.weekday;
  const edit = useBoardEdit();
  const ribbon = [
    config.header.parasha && day.parasha && { key: "header.parasha", text: day.parasha },
    config.header.dafYomi && day.daf && { key: "header.daf", text: `דף יומי: ${day.daf}` },
  ].filter((r): r is { key: string; text: string } => Boolean(r));
  const title = edit.text("header.title", settings?.name ?? "בית הכנסת");
  const address = edit.text("header.address", settings?.address ?? "");
  const subtitle = [
    !edit.hidden("header.weekday") && weekday && { key: "header.weekday", text: weekday },
    !edit.hidden("header.address") && address && { key: "header.address", text: address },
  ].filter((r): r is { key: string; text: string } => Boolean(r));

  return (
    <header className={`tv-header${edit.flipped("header") ? " is-flipped" : ""}`}>
      {(brand || logos) && (
      <div className="tv-header-brand">
        {logos && !edit.hidden("header.sponsor") && config.logos.length > 0 && (
          <span className="tv-logos" {...edit.attr("header.sponsor")}>
            {config.logos.map((l) => (
              <img key={l.id} className="tv-sponsor" src={logoCut(l, light)} alt={l.name} decoding="async" />
            ))}
          </span>
        )}
        {brand && !edit.hidden("header.logo") && (
          <img
            className="tv-logo"
            src={karovimLogo}
            alt="קרובים - להיות קרוב זה יהודי"
            decoding="async"
            {...edit.attr("header.logo")}
          />
        )}
        {brand && (
        <div className="tv-header-main">
          {!edit.hidden("header.title") && (
            <h1 className="tv-title" {...edit.attr("header.title")}>
              {title}
            </h1>
          )}
          {subtitle.length > 0 && (
            <div className="tv-subtitle">
              {subtitle.map((p, i) => (
                <span key={p.key} {...edit.attr(p.key)}>
                  {i > 0 ? " · " : ""}
                  {p.text}
                </span>
              ))}
            </div>
          )}
          {ribbon.length > 0 && (
            <div className="tv-ribbon">
              {ribbon.map((r) => (
                <span key={r.key} {...edit.attr(r.key)}>
                  {r.text}
                </span>
              ))}
            </div>
          )}
        </div>
        )}
      </div>
      )}
      {clock && !edit.hidden("header.clock") && (
        <div className="tv-clock" {...edit.attr("header.clock")}>
          <ClockFace now={now} style={config.clockStyle} />
          {!edit.hidden("header.date") && (
            <div className="tv-clock-date" {...edit.attr("header.date")}>
              {day.hebrew} · {gregorian}
            </div>
          )}
        </div>
      )}
    </header>
  );
}

function SyncStatus({ data, now }: { data: BoardData; now: Date }) {
  const { status, lastSyncedAt } = data.sync;
  const live = status === "live" && !data.stale;
  // A minute after each change, then off the wall: the congregation reads the
  // times, not the connection. The control centre still sees the real state.
  const fresh = useBriefly(live ? "live" : status);
  const edit = useBoardEdit();
  if (!fresh) return null;
  let label: string;
  if (live) label = "מעודכן";
  else if (status === "connecting") label = "מתחבר…";
  else label = lastSyncedAt ? `מציג מידע מ־${describeAge(now.getTime() - lastSyncedAt.getTime())}` : "אין חיבור";
  return (
    <div className="tv-status" {...edit.attr("footer.status")}>
      <span className={`tv-status-dot${live ? "" : status === "connecting" ? " is-connecting" : " is-offline"}`} />
      <span>{label}</span>
    </div>
  );
}

function describeAge(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "הרגע";
  if (minutes < 60) return `לפני ${minutes} דק׳`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `לפני ${hours} שע׳`;
  return `לפני ${Math.floor(hours / 24)} ימים`;
}

