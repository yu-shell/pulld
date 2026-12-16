"use client"

import * as React from "react"
import { Moon, Sun } from "lucide-react"

import { cn } from "@/lib/utils"

const STORAGE_KEY = "theme"

/**
 * The saved choice, or null when there is none worth trusting.
 *
 * Only the two values this button writes count. next-themes keeps its choice under the same key and
 * writes "system" there, and a site moving off it would otherwise read that as "not dark" and force
 * light on every visitor whose OS is dark. Storage can also throw outright — blocked cookies, a
 * sandboxed iframe — and a theme button is not a reason for the page to crash.
 */
function readStoredTheme(): "dark" | "light" | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored === "dark" || stored === "light" ? stored : null
  } catch {
    return null
  }
}

export function ThemeToggle({
  className,
  onClick,
  ...props
}: React.ComponentPropsWithoutRef<"button">) {
  const [dark, setDark] = React.useState(false)

  React.useEffect(() => {
    const stored = readStoredTheme()
    const isDark = stored
      ? stored === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches
    setDark(isDark)
    document.documentElement.classList.toggle("dark", isDark)
  }, [])

  // The caller's own onClick runs here rather than being left to the spread below, which would
  // replace the toggle with it: a button that still looks right and never changes the theme.
  // `preventDefault` is the way to take the toggle over deliberately.
  function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    onClick?.(event)
    if (event.defaultPrevented) return

    // Flip what the document shows rather than this component's last guess: something else on the
    // page may have changed the theme since, and a click should never be a press that does nothing.
    const next = !document.documentElement.classList.contains("dark")
    document.documentElement.classList.toggle("dark", next)
    setDark(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "dark" : "light")
    } catch {
      // Ignore write failures; the theme still changes, it just is not remembered.
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Toggle theme"
      aria-pressed={dark}
      className={cn(
        "inline-flex h-9 w-9 items-center justify-center rounded-md border bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    >
      <Sun className="h-4 w-4 dark:hidden" aria-hidden="true" />
      <Moon className="hidden h-4 w-4 dark:block" aria-hidden="true" />
    </button>
  )
}
