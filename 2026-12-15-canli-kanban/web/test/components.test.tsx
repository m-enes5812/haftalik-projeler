import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { BoardList } from '../src/components/BoardList';
import { BoardView } from '../src/components/BoardView';
import { CardDialog } from '../src/components/CardDialog';
import { ApiError, type Api } from '../src/lib/api';
import { card, event, sampleBoard } from './fixtures';
import { FakeSocket } from './fakeSocket';

const identity = { clientId: 'me', name: 'Ali' };
const options = { socketUrl: 'ws://test/ws', createSocket: FakeSocket.create };

function fakeApi(overrides: Partial<Api> = {}): Api {
  const ok = vi.fn().mockResolvedValue({ value: null, revision: 0 });
  return {
    listBoards: vi.fn().mockResolvedValue([]),
    createBoard: vi.fn(),
    renameBoard: ok,
    createColumn: ok,
    updateColumn: ok,
    deleteColumn: ok,
    createCard: ok,
    updateCard: ok,
    moveCard: ok,
    deleteCard: ok,
    ...overrides,
  } as Api;
}

function connect() {
  const ws = FakeSocket.last();
  act(() => {
    ws.open();
    ws.receive({ type: 'snapshot', board: sampleBoard(5) });
    ws.receive({
      type: 'presence',
      users: [
        { clientId: 'me', name: 'Ali' },
        { clientId: 'o', name: 'Ayşe Kaya' },
      ],
    });
  });
  return ws;
}

beforeEach(() => {
  FakeSocket.instances = [];
});

describe('BoardView', () => {
  it('anlık görüntüyü sütunlara dağıtır, WIP doluluğunu ve çevrimiçi kişileri gösterir', () => {
    render(<BoardView boardId="b1" identity={identity} api={fakeApi()} options={options} />);
    expect(screen.getByText('Pano yükleniyor…')).toBeInTheDocument();
    const ws = connect();

    expect(ws.sent[0]).toEqual({ type: 'subscribe', boardId: 'b1', clientId: 'me', name: 'Ali' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sprint');
    const todo = screen.getByRole('region', { name: 'TODO sütunu' });
    expect(
      within(todo)
        .getAllByTestId('card')
        .map((c) => c.textContent),
    ).toEqual(['Kart a', 'Kart b', 'Kart c']);
    expect(
      within(screen.getByRole('region', { name: 'DOING sütunu' })).getByTestId('column-count'),
    ).toHaveTextContent('1 / 2');
    expect(screen.getByText('2 kişi')).toBeInTheDocument();
    expect(screen.getByText('AK')).toBeInTheDocument();
    expect(screen.getByTestId('connection')).toHaveTextContent('Canlı');
  });

  it('başka kullanıcının olayını anında yansıtır; boşluk görürse resync ister', () => {
    render(<BoardView boardId="b1" identity={identity} api={fakeApi()} options={options} />);
    const ws = connect();

    act(() =>
      ws.receive({
        type: 'event',
        event: event(6, { kind: 'card.created', card: card('n', 'done', 'a0') }),
      }),
    );
    expect(
      within(screen.getByRole('region', { name: 'DONE sütunu' })).getByText('Kart n'),
    ).toBeInTheDocument();

    act(() =>
      ws.receive({ type: 'event', event: event(9, { kind: 'board.renamed', name: 'Atlandı' }) }),
    );
    expect(ws.sent.at(-1)).toEqual({ type: 'resync' });
    expect(screen.queryByText('Atlandı')).not.toBeInTheDocument();
  });

  it('kart ekleme formu API çağırır ve hatayı bildirim olarak gösterir', async () => {
    const user = userEvent.setup();
    const createCard = vi
      .fn()
      .mockRejectedValue(new ApiError(422, 'WIP_LIMIT', '"DOING" sütununun WIP sınırı (2) dolu'));
    render(
      <BoardView
        boardId="b1"
        identity={identity}
        api={fakeApi({ createCard })}
        options={options}
      />,
    );
    connect();

    await user.type(screen.getByLabelText('DOING sütununa kart ekle'), 'Yeni iş{Enter}');
    expect(createCard).toHaveBeenCalledWith('b1', { columnId: 'doing', title: 'Yeni iş' });
    expect(await screen.findByRole('alert')).toHaveTextContent('WIP sınırı (2) dolu');

    await user.click(screen.getByRole('button', { name: 'Kapat' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('kartı klavyeyle başka sütuna taşır: iyimser günceller ve API çağırır', async () => {
    const user = userEvent.setup();
    const moveCard = vi.fn().mockResolvedValue({ value: card('d', 'done', 'a0', 2), revision: 6 });
    render(
      <BoardView boardId="b1" identity={identity} api={fakeApi({ moveCard })} options={options} />,
    );
    connect();

    const d = screen.getByText('Kart d').closest('li')!;
    d.focus();
    await user.keyboard('[Space]');
    await user.keyboard('[ArrowRight]');
    await user.keyboard('[Space]');

    await waitFor(() => expect(moveCard).toHaveBeenCalled());
    const [id, input] = moveCard.mock.calls[0]!;
    expect(id).toBe('d');
    expect(input).toMatchObject({ expectedVersion: 1 });
    expect(input.toColumnId).not.toBe('doing');
  });

  it('reddedilen taşımada resync ister', async () => {
    const moveCard = vi.fn().mockRejectedValue(new ApiError(409, 'CONFLICT', 'Kart değişti'));
    const user = userEvent.setup();
    render(
      <BoardView boardId="b1" identity={identity} api={fakeApi({ moveCard })} options={options} />,
    );
    const ws = connect();

    screen.getByText('Kart d').closest('li')!.focus();
    await user.keyboard('[Space][ArrowRight][Space]');
    await waitFor(() => expect(ws.sent.at(-1)).toEqual({ type: 'resync' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Kart değişti');
  });

  it('kartı açar, düzenler ve kaydeder', async () => {
    const user = userEvent.setup();
    const updateCard = vi.fn().mockResolvedValue({
      value: { ...card('a', 'todo', 'a0', 2), title: 'Yeni başlık' },
      revision: 6,
    });
    render(
      <BoardView
        boardId="b1"
        identity={identity}
        api={fakeApi({ updateCard })}
        options={options}
      />,
    );
    connect();

    await user.click(screen.getByText('Kart a'));
    const dialog = screen.getByRole('dialog');
    const title = within(dialog).getByLabelText('Başlık');
    await user.clear(title);
    await user.type(title, 'Yeni başlık');
    await user.type(within(dialog).getByLabelText('Açıklama'), 'Detay');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));

    expect(updateCard).toHaveBeenCalledWith('a', {
      title: 'Yeni başlık',
      description: 'Detay',
      expectedVersion: 1,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Yeni başlık')).toBeInTheDocument();
  });

  it('sütun ekler, düzenler ve pano adını değiştirir', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      createColumn: vi.fn().mockResolvedValue({ value: null, revision: 6 }),
      updateColumn: vi.fn().mockResolvedValue({ value: null, revision: 6 }),
      renameBoard: vi.fn().mockResolvedValue({ value: { name: 'X' }, revision: 6 }),
    });
    render(<BoardView boardId="b1" identity={identity} api={api} options={options} />);
    connect();

    await user.type(screen.getByLabelText('Yeni sütun adı'), 'İnceleme');
    await user.type(screen.getByLabelText('Yeni sütun WIP sınırı'), '2');
    await user.click(screen.getByRole('button', { name: 'Sütun ekle' }));
    expect(api.createColumn).toHaveBeenCalledWith('b1', { name: 'İnceleme', wipLimit: 2 });

    await user.click(screen.getByRole('button', { name: 'DOING sütununu düzenle' }));
    expect(screen.getByRole('button', { name: 'Sil' })).toBeDisabled();
    await user.clear(screen.getByLabelText('WIP sınırı'));
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(api.updateColumn).toHaveBeenCalledWith('doing', { name: 'DOING', wipLimit: null });

    await user.click(screen.getByRole('button', { name: 'Pano adını değiştir' }));
    const nameInput = screen.getByLabelText('Pano adı');
    await user.clear(nameInput);
    await user.type(nameInput, 'Yeni pano{Enter}');
    expect(api.renameBoard).toHaveBeenCalledWith('b1', 'Yeni pano');
  });

  it('olmayan pano için bilgi verir', () => {
    render(<BoardView boardId="yok" identity={identity} api={fakeApi()} options={options} />);
    const ws = FakeSocket.last();
    act(() => {
      ws.open();
      ws.receive({ type: 'error', code: 'NOT_FOUND', message: 'yok' });
    });
    expect(screen.getByRole('heading', { name: 'Pano bulunamadı' })).toBeInTheDocument();
  });

  it('bağlantı koparsa durumu gösterir', () => {
    render(<BoardView boardId="b1" identity={identity} api={fakeApi()} options={options} />);
    const ws = connect();
    act(() => ws.drop());
    expect(screen.getByTestId('connection')).toHaveTextContent('yeniden deneniyor');
  });
});

describe('CardDialog', () => {
  it('başka biri değiştirince uyarır, silince bunu söyler', () => {
    const base = card('a', 'todo', 'a0', 1);
    const props = { columnName: 'TODO', onSave: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<CardDialog card={base} {...props} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<CardDialog card={{ ...base, version: 2 }} {...props} />);
    expect(screen.getByRole('alert')).toHaveTextContent('başka biri tarafından değiştirildi');

    rerender(<CardDialog card={null} {...props} />);
    expect(screen.getByRole('alert')).toHaveTextContent('silindi');
  });

  it('Escape ve arka plan tıklaması kapatır, silme onClose çağırır', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDelete = vi.fn().mockResolvedValue({ value: null, revision: 1 });
    render(
      <CardDialog
        card={card('a', 'todo', 'a0')}
        columnName="TODO"
        onSave={vi.fn()}
        onDelete={onDelete}
        onClose={onClose}
      />,
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
});

describe('BoardList', () => {
  it('panoları listeler ve yeni pano oluşturup ona yönlendirir', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      listBoards: vi
        .fn()
        .mockResolvedValue([{ id: 'b1', name: 'Sprint', cardCount: 4, updatedAt: '' }]),
      createBoard: vi.fn().mockResolvedValue(sampleBoard()),
    });
    render(<BoardList api={api} />);
    expect(await screen.findByRole('link', { name: /Sprint/ })).toHaveAttribute(
      'href',
      '#/boards/b1',
    );
    expect(screen.getByText('4 kart')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Yeni pano adı'), 'Yeni');
    await user.click(screen.getByRole('button', { name: 'Pano oluştur' }));
    expect(api.createBoard).toHaveBeenCalledWith('Yeni');
    expect(window.location.hash).toBe('#/boards/b1');
    window.location.hash = '';
  });

  it('liste boşsa ve hata olursa bilgi verir', async () => {
    render(<BoardList api={fakeApi()} />);
    expect(await screen.findByText(/Henüz pano yok/)).toBeInTheDocument();

    render(
      <BoardList
        api={fakeApi({ listBoards: vi.fn().mockRejectedValue(new Error('Sunucuya ulaşılamadı')) })}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Sunucuya ulaşılamadı');
  });
});

describe('App', () => {
  it('önce ad sorar, sonra pano listesini gösterir', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('[]', { status: 200 })));
    render(<App />);
    await user.type(screen.getByLabelText('Adın'), 'Zeynep');
    await user.click(screen.getByRole('button', { name: 'Devam et' }));
    expect(screen.getByText('Zeynep')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Panolar' })).toBeInTheDocument();
    expect(localStorage.getItem('kanban.name')).toBe('Zeynep');

    await user.click(screen.getByRole('button', { name: 'değiştir' }));
    expect(screen.getByLabelText('Adın')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
