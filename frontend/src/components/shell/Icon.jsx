/** Minimal line icons (24-unit viewBox) so the shell doesn't depend on emoji glyphs. */
const P = {
  home:     "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  insights: "M4 20V10m6 10V4m6 16v-7m4 7H2",
  content:  "M4 20h4l10-10-4-4L4 16zM13 7l4 4",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8 4l-2-.6-.4-1.5 1.2-1.7-1.4-1.4-1.7 1.2-1.5-.4L14 4h-4l-.6 2-1.5.4-1.7-1.2-1.4 1.4 1.2 1.7-.4 1.5L4 12l2 .6.4 1.5-1.2 1.7 1.4 1.4 1.7-1.2 1.5.4L10 20h4l.6-2 1.5-.4 1.7 1.2 1.4-1.4-1.2-1.7.4-1.5z",
  canvas:   "M4 4h16v12H4zM8 20h8M12 16v4M8 12l3-3 2 2 3-4",
  memory:   "M12 3a5 5 0 0 0-5 5v1a4 4 0 0 0-2 7 4 4 0 0 0 4 5h6a4 4 0 0 0 4-5 4 4 0 0 0-2-7V8a5 5 0 0 0-5-5zM9 12h6M12 9v6",
  recipes:  "M7 4v16l12-8zM3 5v14",
  theses:   "M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5",
  tasks:    "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  mic:      "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6",
  stop:     "M6 6h12v12H6z",
  field:    "M4 5h16v11H8l-4 4z",
  cc:       "M3 6h18v12H3zM8 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3",
  news:     "M4 5h13v14H4zM7 9h7M7 12h7M7 15h4M17 8h3v9a2 2 0 0 1-2 2",
  map:      "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
  map3d:    "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  board:    "M3 4h18v13H3zM12 17v3M8 20h8",
  user:     "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  users:    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20a7 7 0 0 1 14 0M16 4a3.5 3.5 0 0 1 0 7M22 20a7 7 0 0 0-5-6.7",
  help:     "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7M12 17h.01",
  power:    "M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0",
  open:     "M7 17L17 7M8 7h9v9",
  dots:     "M5 12h.01M12 12h.01M19 12h.01",
  check:    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.5l2.5 2.5 4.5-5",
  circle:   "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  close:    "M6 6l12 12M18 6L6 18",
  bell:     "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  spark:    "M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8",
  logo:     "M5 19V5l9 9V5m0 0l5 5",
  pin:      "M12 2a5 5 0 0 0-5 5c0 4 5 11.5 5 11.5S17 11 17 7a5 5 0 0 0-5-5zm0 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4z",
};
export default function Icon({ name, size = 18, color = "currentColor", stroke = 1.6, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: "block", ...style }} aria-hidden>
      <path d={P[name] || P.circle} />
    </svg>
  );
}
