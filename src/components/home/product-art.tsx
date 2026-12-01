import { useId } from "react";
import type { CategoryKey } from "./catalogue";

// Original illustrative product studies. They are not supplier product photographs.
export function ProductArt({ kind, className = "" }: { kind: CategoryKey; className?: string }) {
  const id = useId().replaceAll(":", "");
  return <svg className={`product-art art-${kind} ${className}`} viewBox="0 0 300 230" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={`${id}-kraft`} x1="95" y1="45" x2="235" y2="210" gradientUnits="userSpaceOnUse"><stop stopColor="var(--art-kraft-light)" /><stop offset="1" stopColor="var(--art-kraft)" /></linearGradient>
      <linearGradient id={`${id}-fabric`} x1="100" y1="30" x2="190" y2="215" gradientUnits="userSpaceOnUse"><stop stopColor="var(--art-fabric-light)" /><stop offset="1" stopColor="var(--art-fabric)" /></linearGradient>
      <linearGradient id={`${id}-metal`} x1="65" y1="60" x2="220" y2="180" gradientUnits="userSpaceOnUse"><stop stopColor="var(--art-metal-light)" /><stop offset=".45" stopColor="var(--art-metal)" /><stop offset=".7" stopColor="var(--art-metal-light)" /><stop offset="1" stopColor="var(--art-metal-dark)" /></linearGradient>
    </defs>
    <ellipse cx="153" cy="202" rx={kind === "apparel" ? 62 : 85} ry="10" fill="var(--art-shadow)" />
    {kind === "packaging" && <g strokeLinejoin="round">
      <path d="m70 103 95-42 77 38-94 47-78-43Z" fill="var(--art-kraft-dark)" />
      <path d="m70 103 78 43v66l-78-44v-65Z" fill={`url(#${id}-kraft)`} />
      <path d="m148 146 94-47v66l-94 47v-66Z" fill="var(--art-kraft)" />
      <path d="m70 103-27-31 93-39 29 28-95 42Z" fill="var(--art-kraft-light)" />
      <path d="m165 61 30-22 75 36-28 24-77-38Z" fill="var(--art-kraft-mid)" />
      <path d="m70 103 78 43-29 29-77-43 28-29Z" fill="var(--art-kraft-mid)" />
      <path d="m148 146 94-47 29 28-94 48-29-29Z" fill="var(--art-kraft-light)" />
      <path d="m165 61 1 75M73 110v53m80-10v52m80-99v54" stroke="var(--art-kraft-dark)" strokeOpacity=".2" />
      <path d="m187 176 30-15v13l-30 15v-13Z" fill="var(--art-paper)" />
      <path d="m191 178 20-10m-20 14 14-7" stroke="var(--art-kraft-dark)" strokeWidth="1.5" opacity=".6" />
    </g>}
    {kind === "apparel" && <g strokeLinejoin="round">
      <path d="m110 49 24-12h32l25 12 41 39-24 30-22-17 5 100H107l4-100-22 17-24-30 45-39Z" fill={`url(#${id}-fabric)`} />
      <path d="m134 37 16 21 16-21-3 31-13-10-13 10-3-31Z" fill="var(--art-fabric-dark)" />
      <path d="M150 59v142M111 53l-4 148M188 53l3 148" stroke="var(--art-fabric-dark)" strokeOpacity=".55" />
      <path d="M166 89h17v23h-17z" stroke="var(--art-fabric-dark)" />
      <path d="m109 184 81 1M82 100l13 12m109-1 15-15" stroke="var(--art-fabric-light)" strokeOpacity=".45" />
      {[82, 104, 126, 148, 170].map(y => <circle key={y} cx="153" cy={y} r="1.6" fill="var(--art-paper)" />)}
    </g>}
    {kind === "electronics" && <g strokeLinejoin="round">
      <path d="m67 109 110-53 63 35-111 55-62-37Z" fill="var(--art-component-light)" />
      <path d="m67 109 62 37v45l-62-36v-46Z" fill="var(--art-component)" />
      <path d="m129 146 111-55v46l-111 54v-45Z" fill="var(--art-component-dark)" />
      {[0, 1, 2, 3, 4].map(n => <g key={n} transform={`translate(${n * 21} ${n * -10.3})`}>
        <path d="m78 105 12-6 39 23-12 6-39-23Z" fill="var(--art-metal-dark)" />
        <ellipse cx="105" cy="108" rx="8" ry="4.5" fill="var(--art-metal-light)" />
        <path d="m101 109 8-3" stroke="var(--art-metal-dark)" strokeWidth="1.5" />
        <path d="M138 151v17" stroke="var(--art-component-light)" strokeOpacity=".4" />
      </g>)}
      <path d="m78 153 27 16v10l-27-16v-10Z" fill="var(--art-component-dark)" />
    </g>}
    {kind === "food" && <g strokeLinejoin="round">
      <path d="M104 50q47 14 92 0l-8 37q28 53 21 98-51 32-111 0-8-43 19-98l-13-37Z" fill={`url(#${id}-kraft)`} />
      <path d="M104 50q47 14 92 0l-3 13q-46 12-86-1l-3-12Z" fill="var(--art-kraft-dark)" />
      <path d="M126 75q20 8 43 0" stroke="var(--art-kraft-dark)" strokeWidth="3" />
      <path d="M117 110h71v60h-71z" fill="var(--art-paper)" />
      <path d="M151 157v-38m0 12q-18-1-12-12 12 1 12 12Zm0 10q-18-1-12-12 12 1 12 12Zm0-10q18-1 12-12-12 1-12 12Zm0 10q18-1 12-12-12 1-12 12Z" stroke="var(--art-kraft-dark)" strokeWidth="1.5" />
      <path d="m108 100-5 74m92-69 6 70" stroke="var(--art-kraft-dark)" strokeOpacity=".2" />
    </g>}
    {kind === "industrial" && <g strokeLinejoin="round">
      <g transform="rotate(-24 148 120)">
        <path d="M133 77h32v110l-16 15-16-15V77Z" fill={`url(#${id}-metal)`} />
        {Array.from({ length: 10 }, (_, n) => <path key={n} d={`m133 ${100 + n * 8} 32-7`} stroke="var(--art-metal-dark)" strokeWidth="2" strokeOpacity=".55" />)}
        <path d="m116 50 33-18 34 18v36l-34 19-33-19V50Z" fill="var(--art-metal)" />
        <path d="m116 50 33 19 34-19-34-18-33 18Z" fill="var(--art-metal-light)" />
        <path d="m149 69 34-19v36l-34 19V69Z" fill="var(--art-metal-dark)" />
      </g>
      <g transform="translate(61 104) rotate(14)">
        <path d="m85 28 26-15 29 15v26l-28 16-27-16V28Z" fill="var(--art-metal)" />
        <path d="m85 28 27 16 28-16-29-15-26 15Z" fill="var(--art-metal-light)" />
        <ellipse cx="112" cy="29" rx="12" ry="6" fill="var(--art-metal-dark)" />
        <path d="m112 44 28-16v26l-28 16V44Z" fill="var(--art-metal-dark)" />
      </g>
    </g>}
    {kind === "office" && <g strokeLinejoin="round">
      {[0, 1, 2].map(n => <g key={n} transform={`translate(0 ${n * -29})`}>
        <path d="m65 141 105-45 70 36-105 49-70-40Z" fill="var(--art-tray-light)" />
        <path d="m65 141 70 40v25l-70-41v-24Z" fill="var(--art-tray)" />
        <path d="m135 181 105-49v25l-105 49v-25Z" fill="var(--art-tray-dark)" />
        <path d="m77 142 95-39 53 28-94 44-54-33Z" fill="var(--art-paper)" />
        <path d="m97 140 62-26m-48 35 62-26m-49 34 62-26" stroke="var(--outline-variant)" />
      </g>)}
    </g>}
  </svg>;
}
