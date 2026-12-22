import { Fragment } from 'react';
import { MINECRAFT_MODPACK_URL, type MinecraftView } from '../../../lib/minecraft-feed';
import { BrandIcon } from '../brand-icon';
import { Ore, StepArt } from './drawings';
import { Recipe } from './recipe';

const NEW_TAB = <span className="sr"> (opens in a new tab)</span>;

/** How to join, as a recipe: the modpack, the Discord, the address. */
export function Join({
  view,
  invite,
  discordName,
}: {
  view: MinecraftView;
  invite: string | null;
  discordName: string;
}) {
  const { server } = view;
  const link = (href: string, words: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {words}
      {NEW_TAB}
    </a>
  );
  return (
    <section className="mc-layer mc-dirt on-dark" id="join" aria-labelledby="mc-join">
      <div className="mc-edge mc-e1" aria-hidden="true" />
      <div className="d-wrap">
        <Ore n="copper" />
        <h2 className="d-h2" id="mc-join">
          How to join
        </h2>
        <Recipe
          steps={[
            {
              title: 'Get the modpack',
              done: 'Got it',
              art: <StepArt n="modpack" />,
              text: (
                <>
                  Install{' '}
                  {link(MINECRAFT_MODPACK_URL, `${server.modpack} ${server.modpackVersion}`)} from
                  CurseForge.
                </>
              ),
            },
            {
              title: 'Become a Tadpole',
              done: 'Verified',
              art: <StepArt n="discord" />,
              text: (
                <>
                  Join the{' '}
                  {invite ? link(invite, `${discordName} Discord`) : `${discordName} Discord`} and
                  verify as a Tadpole.
                </>
              ),
            },
            {
              title: 'Add the server',
              done: 'Added',
              art: <StepArt n="server" />,
              text: (
                <>
                  In Minecraft, go to <b>Multiplayer → Add Server</b> and enter{' '}
                  <code>
                    {view.address.split('.').map((part, i) => (
                      <Fragment key={i}>
                        {i > 0 && (
                          <>
                            <wbr />.
                          </>
                        )}
                        {part}
                      </Fragment>
                    ))}
                  </code>
                </>
              ),
            },
          ]}
        />
        <div className="mc-note">
          <p>
            Only verified Tadpoles can join: the server checks your Discord link. The first time you
            join, the server will give you a code to verify in the Discord.
          </p>
          {invite && (
            <a
              className="d-btn d-btn-discord"
              href={invite}
              target="_blank"
              rel="noopener noreferrer"
            >
              <BrandIcon n="discord" size={22} />
              Join {discordName}
              {NEW_TAB}
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
