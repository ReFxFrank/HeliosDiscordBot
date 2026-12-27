import { FROG_COPIES_PER_SHINY, type TwitchChatConfig } from '@refx/shared';
import { FrogShelves } from '../../../../components/pond/frogs/frog-shelves';
import { frogBoxTerms, frogProgressText, type FrogBook } from '../../../../lib/frog-page';

/** The frog collection on the plain theme, under the account strip: the box's terms, then the frogs. */
export function FrogsBody({
  config,
  book,
}: {
  config: Pick<TwitchChatConfig, 'frogBox' | 'points'>;
  book: FrogBook;
}) {
  const { open, collection, show } = config.frogBox;
  const { price, rules } = frogBoxTerms(config);
  return (
    <>
      <section className="tlb-panel trw-frogs" aria-labelledby="trw-frogs-title">
        <h2 id="trw-frogs-title" className="trw-section-title">
          {book.signedIn ? `You have ${frogProgressText(book)}` : `${book.total} frogs to collect`}
        </h2>
        <p>
          {price === null ? (
            'Boxes are closed right now.'
          ) : (
            <>
              Type <strong>!{open.command}</strong> in chat to open a mystery box
              {price === 'free' ? '. It’s free' : ` for ${price}`}, and keep the frog inside.
            </>
          )}{' '}
          {rules.join(' ')}
        </p>
        <p>
          {FROG_COPIES_PER_SHINY} copies of a frog make a Shiny.{' '}
          <strong>!{collection.command}</strong> puts your collection on stream, and{' '}
          <strong>!{show.command} 7</strong> shows frog #7 up close.
        </p>
      </section>
      <section className="tlb-panel trw-frogs" aria-label="All the frogs">
        <FrogShelves book={book} />
      </section>
    </>
  );
}
