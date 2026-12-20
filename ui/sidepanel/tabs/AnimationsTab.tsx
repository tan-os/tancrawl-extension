import { Code, List, type TabProps } from "./common";

export function AnimationsTab({ capture }: TabProps) {
  const a = capture.animations;
  return (
    <div>
      <p className="muted">{a.length} animation/transition definition(s) detected. Values marked “runtime” were read from live animation objects and may change during playback.</p>
      <table>
        <thead><tr><th>Source</th><th>Name</th><th>Target</th><th>Timing</th></tr></thead>
        <tbody>
          {a.map((x, i) => (
            <tr key={i}>
              <td>{x.source}{x.runtime && <div className="badge">runtime</div>}</td>
              <td>{x.name ?? "—"}{x.warning && <div className="muted">{x.warning}</div>}</td>
              <td>{x.target ?? "—"}</td>
              <td>
                {x.duration !== undefined && `${x.duration}ms`}
                {x.delay ? ` delay ${x.delay}ms` : ""}
                {x.iterations !== undefined && ` × ${x.iterations}`}
                {x.easing && ` ${x.easing}`}
                {x.playState && <div className="muted">{x.playState}{x.currentTime != null ? ` @ ${Math.round(x.currentTime)}ms` : ""}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Code label="Keyframes" text={capture.keyframesCss.join("\n\n") || "(no accessible keyframes)"} />
      <h3>Limitations</h3>
      <List items={capture.limitations.filter((l) => /anim|canvas|video|scroll/i.test(l))} />
    </div>
  );
}
