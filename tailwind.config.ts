import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#1a1a18",
        muted: "#6b6860",
        accent: "#2c5530",
        "accent-hover": "#1e3d22",
        danger: "#9b2c2c",
        warn: "#9a6a00",
        surface: "#ffffff",
        canvas: "#f4f3ef",
        line: "#d4d0c8",
      },
      fontFamily: {
        serif: ['"Times New Roman"', "Times", "serif"],
        mono: ['"SF Mono"', '"Fira Code"', "Consolas", "monospace"],
      },
      keyframes: {
        mblink: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: ".25" },
        },
        fadeup: {
          from: { opacity: "0", transform: "translateY(3px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        mblink: "mblink 2.4s ease-in-out infinite",
        fadeup: "fadeup .3s ease-out",
      },
    },
  },
  plugins: [],
};

export default config;
