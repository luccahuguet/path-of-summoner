import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js'
import { normalizeSupportLookupName, type ResolvedRecommendedSupports } from './recommended-supports.ts'

// Ensure only one recommended-supports popover is open at a time across the page.
const [activeTooltipId, setActiveTooltipId] = createSignal<string | null>(null)
let nextTooltipSeq = 0

export interface PopoverPosition {
  top: number
  left: number
  maxHeight: number
}

export function computePopoverPosition(
  triggerRect: { top: number; bottom: number; left: number; right: number },
  popoverSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
  gap = 6,
): PopoverPosition {
  const maxWidth = Math.max(0, viewport.width - margin * 2)
  const width = Math.min(popoverSize.width > 0 ? popoverSize.width : Math.min(352, maxWidth), maxWidth)
  const maxHeight = Math.max(120, viewport.height - margin * 2)
  const height = Math.min(popoverSize.height > 0 ? popoverSize.height : 280, maxHeight)

  // Align right edge with trigger when trigger sits in the right half, else align left edge, then clamp strictly inside viewport.
  const triggerCenterX = (triggerRect.left + triggerRect.right) / 2
  const preferredLeft = triggerCenterX > viewport.width / 2 ? triggerRect.right - width : triggerRect.left
  const left = Math.max(margin, Math.min(preferredLeft, viewport.width - margin - width))

  const belowTop = triggerRect.bottom + gap
  const aboveTop = triggerRect.top - gap - height
  let top: number
  if (belowTop + height <= viewport.height - margin) {
    top = belowTop
  } else if (aboveTop >= margin) {
    top = aboveTop
  } else {
    top = Math.max(margin, Math.min(belowTop, viewport.height - margin - height))
  }

  return {
    top: Math.round(top),
    left: Math.round(left),
    maxHeight: Math.round(maxHeight),
  }
}

export function resetActiveRecommendedTooltip() {
  setActiveTooltipId(null)
}

export default function RecommendedSupportsTooltip(props: {
  id: string
  minionName: string
  data: ResolvedRecommendedSupports
  pickedSupports?: readonly (string | null | undefined)[]
  variant?: 'pool' | 'lineup'
}) {
  const instanceId = `rec-sup-${props.id}-${++nextTooltipSeq}`
  const popoverId = `${instanceId}-popover`
  const [pinned, setPinned] = createSignal(false)
  const [hovered, setHovered] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  const [position, setPosition] = createSignal<PopoverPosition>({ top: 8, left: 8, maxHeight: 480 })

  let wrapperEl: HTMLSpanElement | undefined
  let triggerEl: HTMLButtonElement | undefined
  let popoverEl: HTMLDivElement | undefined
  let hoverLeaveTimer: ReturnType<typeof setTimeout> | undefined
  let suppressNextFocusOpen = false

  const isOpen = createMemo(() => activeTooltipId() === instanceId && (pinned() || hovered() || focused()))

  const pickedSet = createMemo(() => {
    const set = new Set<string>()
    for (const item of props.pickedSupports ?? []) {
      if (typeof item === 'string' && item.trim()) set.add(normalizeSupportLookupName(item))
    }
    return set
  })

  const clearLeaveTimer = () => {
    if (hoverLeaveTimer !== undefined) {
      clearTimeout(hoverLeaveTimer)
      hoverLeaveTimer = undefined
    }
  }

  const closeAll = () => {
    clearLeaveTimer()
    setPinned(false)
    setHovered(false)
    setFocused(false)
    if (activeTooltipId() === instanceId) setActiveTooltipId(null)
  }

  const updatePosition = (closeIfOutOfViewport = false) => {
    if (typeof window === 'undefined' || !triggerEl || typeof triggerEl.getBoundingClientRect !== 'function') return
    const triggerRect = triggerEl.getBoundingClientRect()
    const vh = window.innerHeight
    if (closeIfOutOfViewport && (triggerRect.bottom < 0 || triggerRect.top > vh)) {
      closeAll()
      return
    }
    const popoverRect = popoverEl && typeof popoverEl.getBoundingClientRect === 'function'
      ? popoverEl.getBoundingClientRect()
      : { width: 0, height: 0 }
    const vw = document.documentElement?.clientWidth || window.innerWidth
    setPosition(computePopoverPosition(
      triggerRect,
      { width: popoverRect.width, height: popoverRect.height },
      { width: vw, height: vh },
    ))
  }

  // When another tooltip takes focus/hover/click, reset our local open flags cleanly.
  createEffect(() => {
    if (activeTooltipId() !== instanceId && (pinned() || hovered() || focused())) {
      clearLeaveTimer()
      setPinned(false)
      setHovered(false)
      setFocused(false)
    }
  })

  createEffect(() => {
    if (!isOpen()) return
    updatePosition()
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => updatePosition(false)) : 0
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAll()
        if (triggerEl && typeof triggerEl.focus === 'function' && document.activeElement !== triggerEl) {
          suppressNextFocusOpen = true
          triggerEl.focus()
          suppressNextFocusOpen = false
        }
      }
    }
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (!target) return
      if (wrapperEl?.contains(target) || popoverEl?.contains(target)) return
      closeAll()
    }
    const onResize = () => updatePosition(false)
    const onScroll = () => updatePosition(true)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    onCleanup(() => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    })
  })

  onCleanup(() => {
    clearLeaveTimer()
    if (activeTooltipId() === instanceId) setActiveTooltipId(null)
  })

  const handleMouseEnter = () => {
    clearLeaveTimer()
    setActiveTooltipId(instanceId)
    setHovered(true)
  }

  const handleMouseLeave = () => {
    clearLeaveTimer()
    if (typeof setTimeout === 'function') {
      hoverLeaveTimer = setTimeout(() => {
        setHovered(false)
        if (!pinned() && !focused() && activeTooltipId() === instanceId) setActiveTooltipId(null)
      }, 120)
    } else {
      setHovered(false)
      if (!pinned() && !focused() && activeTooltipId() === instanceId) setActiveTooltipId(null)
    }
  }

  const handleFocusIn = () => {
    if (suppressNextFocusOpen) {
      suppressNextFocusOpen = false
      return
    }
    clearLeaveTimer()
    setActiveTooltipId(instanceId)
    setFocused(true)
  }

  const handleFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null
    if (next && (wrapperEl?.contains(next) || popoverEl?.contains(next))) return
    setFocused(false)
    // When focus moves explicitly to another focusable control outside, unpin too.
    // When clicking/scrolling non-focusable content inside the popover, relatedTarget is null
    // and outside clicks are already handled by the document pointerdown listener.
    if (next !== null) setPinned(false)
    if (!hovered() && (!pinned() || next !== null) && activeTooltipId() === instanceId) {
      setActiveTooltipId(null)
    }
  }

  const handleClick = (event: MouseEvent) => {
    event.stopPropagation()
    clearLeaveTimer()
    if (pinned()) {
      closeAll()
    } else {
      setActiveTooltipId(instanceId)
      setPinned(true)
    }
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && isOpen()) {
      event.preventDefault()
      event.stopPropagation()
      closeAll()
    }
  }

  const triggerAriaLabel = () => {
    const scope = props.data.isInheritedBindSpectre
      ? `In-game recs — Bind Spectre recommended supports for ${props.minionName}`
      : `In-game recs — recommended supports for ${props.minionName}`
    return `${scope} (${props.data.modeledCount} of ${props.data.totalCount} modeled)`
  }

  const statusBadgeLabel = (status: 'modeled' | 'not-scored-for-minion' | 'not-modeled') => {
    if (status === 'modeled') return 'Modeled'
    if (status === 'not-scored-for-minion') return 'Not scored here'
    return 'Not modeled'
  }

  const isPicked = (name: string, canonicalName: string | null) => {
    const picked = pickedSet()
    if (!picked.size) return false
    if (canonicalName && picked.has(normalizeSupportLookupName(canonicalName))) return true
    return picked.has(normalizeSupportLookupName(name))
  }

  return (
    <span
      ref={wrapperEl}
      class="rec-supports-wrap"
      classList={{ 'is-lineup': props.variant === 'lineup', 'is-open': isOpen() }}
      data-rec-supports-group={props.id}
      data-rec-supports-variant={props.variant ?? 'pool'}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocusIn={handleFocusIn}
      onFocusOut={handleFocusOut}
    >
      <button
        ref={triggerEl}
        type="button"
        name={`${props.variant === 'lineup' ? `lineup-${props.id}` : props.id}-recommended-supports`}
        class="rec-supports-trigger"
        classList={{ 'is-lineup': props.variant === 'lineup' }}
        aria-expanded={isOpen()}
        aria-controls={isOpen() ? popoverId : undefined}
        aria-label={triggerAriaLabel()}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        <span class="rec-supports-trigger-icon" aria-hidden="true">i</span>
        <span>In-game recs</span>
      </button>
      <Show when={isOpen()}>
        <div
          ref={popoverEl}
          id={popoverId}
          role="region"
          aria-label={triggerAriaLabel()}
          class="rec-supports-popover"
          data-rec-supports-popover={props.id}
          style={{
            top: `${position().top}px`,
            left: `${position().left}px`,
            'max-height': `${position().maxHeight}px`,
          }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <div class="rec-supports-header">
            <div class="rec-supports-title-group">
              <strong class="rec-supports-heading">{props.data.heading}</strong>
              <span class="rec-supports-meta">
                {props.data.isInheritedBindSpectre
                  ? `Shared across Bind Spectre species · PoE2 ${props.data.patch} Tiers 1–5`
                  : `PoE2 ${props.data.patch} gem recommendations · Tiers 1–5`}
              </span>
            </div>
            <div class="rec-supports-header-right">
              <span class="rec-supports-summary" data-rec-supports-summary>
                {props.data.modeledCount} of {props.data.totalCount} modeled
              </span>
              <button
                type="button"
                class="rec-supports-close"
                tabIndex={-1}
                aria-label="Close recommended supports"
                onClick={event => {
                  event.stopPropagation()
                  closeAll()
                }}
              >
                ×
              </button>
            </div>
          </div>
          <ol class="rec-supports-tiers">
            <For each={props.data.tiers}>{tierGroup => (
              <li class="rec-supports-tier" data-rec-tier={tierGroup.tier}>
                <span class="rec-supports-tier-label">Tier {tierGroup.tier}</span>
                <ul class="rec-supports-items">
                  <For each={tierGroup.entries}>{entry => {
                    const picked = () => entry.modeled && isPicked(entry.name, entry.canonicalName)
                    return (
                      <li
                        class="rec-supports-item"
                        classList={{
                          'is-modeled': entry.status === 'modeled',
                          'is-not-scored-for-minion': entry.status === 'not-scored-for-minion',
                          'is-unmodeled': entry.status === 'not-modeled',
                          'is-picked': picked(),
                        }}
                        data-rec-support={entry.name}
                        data-rec-status={entry.status}
                        data-rec-picked={picked() ? 'true' : undefined}
                      >
                        <span class="rec-supports-name">{entry.name}</span>
                        <span class="rec-supports-badges">
                          <Show when={picked()}>
                            <span class="rec-supports-badge is-picked">Picked</span>
                          </Show>
                          <span
                            class="rec-supports-badge"
                            classList={{
                              'is-modeled': entry.status === 'modeled',
                              'is-not-scored-for-minion': entry.status === 'not-scored-for-minion',
                              'is-unmodeled': entry.status === 'not-modeled',
                            }}
                          >
                            {statusBadgeLabel(entry.status)}
                          </span>
                        </span>
                      </li>
                    )
                  }}</For>
                </ul>
              </li>
            )}</For>
          </ol>
          <p class="rec-supports-footnote">
            Modeled supports are scored for this minion. Not scored here and Not modeled supports stay outside scoring for this minion.
          </p>
        </div>
      </Show>
    </span>
  )
}
