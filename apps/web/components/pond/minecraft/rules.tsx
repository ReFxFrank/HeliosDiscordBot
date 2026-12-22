import { Art } from '../art';
import { Ore } from './drawings';

/** The server rules, exactly as the community wrote them, in order. */
export const MINECRAFT_RULES = [
  'Be kind',
  'Keep chat stream-friendly',
  'No griefing or stealing',
  'Ask before building near others',
  'No laggy farms',
  'Listen to the mods',
  'Have fun!',
] as const;

/** The rules, laid like bricks, on the bedrock at the bottom of the page. */
export function Rules({ serverName }: { serverName: string }) {
  return (
    <section className="mc-layer mc-bed on-dark" id="rules" aria-labelledby="mc-rules">
      <div className="mc-edge mc-e4" aria-hidden="true" />
      <div className="d-wrap">
        <Ore n="emerald" top={150} />
        <h2 className="d-h2" id="mc-rules">
          Server rules
        </h2>
        <ol className="mc-rules" role="list">
          {MINECRAFT_RULES.map((rule, i) => (
            <li key={rule} data-in="drop">
              <b aria-hidden="true">{i + 1}</b>
              <span>
                <span className="sr">Rule {i + 1}: </span>
                {rule}
              </span>
              {i === MINECRAFT_RULES.length - 1 && (
                <span className="mc-fun" aria-hidden="true">
                  <Art n="peek" mood="happy" />
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="mc-legal">
          <p>Made with love for the {serverName} community.</p>
          <p>
            Not an official Minecraft product. Not approved by or associated with Mojang or
            Microsoft.
          </p>
        </div>
      </div>
    </section>
  );
}
