const baseUrl = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/')

export const BRAND_MARK_SRC = `${baseUrl}favicon.svg`

export default function BrandMark(props: { class: string }) {
  return (
    <img
      class={props.class}
      src={BRAND_MARK_SRC}
      width={32}
      height={32}
      alt=""
      aria-hidden="true"
    />
  )
}
