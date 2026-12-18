import { useEffect } from "react"

export function useReaderFocus(id: string | undefined, track: boolean) {
  useEffect(() => {
    if (!id) return
    const element = document.getElementById(id)
    if (!element) return
    element.focus()
    if (!track) return
    const reveal = () => {
      if (document.activeElement !== element) return
      const passage = element.querySelector("mark") ?? element
      passage.scrollIntoView({ block: "start" })
    }
    reveal()
    window.addEventListener("resize", reveal)
    return () => window.removeEventListener("resize", reveal)
  }, [id, track])
}
