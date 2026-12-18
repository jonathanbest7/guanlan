import { useEffect, useRef, type DragEvent, type MouseEvent } from 'react';
import { ExternalLink, MessagesSquare, RotateCw, Volume2, VolumeX, X } from 'lucide-react';
import { bridge, message } from '../lib/bridge.ts';
import { BarrageLayer } from '../lib/barrage.ts';
import { tapChat } from '../lib/chat-router.ts';
import { FeedRunner } from '../lib/feed.ts';
import { createFeedPort } from '../lib/stream-port.ts';
import { cls } from '../lib/format.ts';
import { useDeck, type RoomEntry } from '../state/deck.ts';
import { IconButton } from './IconButton.tsx';

const report = (error: unknown): void => console.error('[guanlan]', message(error));

export function StagePane({ room, maximized }: { room: RoomEntry; maximized: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<BarrageLayer | null>(null);
  const runner = useRef<FeedRunner | null>(null);
  const firstBitrate = useRef(room.bitrate);
  const index = useDeck((state) => state.rooms.findIndex((item) => item.roomId === room.roomId));
  const volume = useDeck((state) => state.volume);
  const barrage = useDeck((state) => state.barrage);
  const streamerUid = room.summary?.streamerUid;

  // 房间号不变就不重建播放器，清晰度变化交给下面的 effect 处理
  useEffect(() => {
    const element = video.current;
    const surface = host.current;
    if (!element || !surface) return;
    const layer = new BarrageLayer(surface, useDeck.getState().barrage);
    const feed = new FeedRunner(
      room.roomId,
      element,
      createFeedPort(),
      (status) => {
        if (status.phase === 'failed') console.warn(`[guanlan] 房间 ${room.roomId} ${status.cdn}：${status.note}`);
        useDeck.getState().patchFeed(room.roomId, status);
      },
      firstBitrate.current,
    );
    overlay.current = layer;
    runner.current = feed;
    const untap = tapChat(room.roomId, (packet) => layer.push(packet.text, packet.color));
    feed.start();
    return () => {
      untap();
      feed.dispose();
      layer.dispose();
      overlay.current = null;
      runner.current = null;
    };
  }, [room.roomId]);

  useEffect(() => {
    runner.current?.setBitrate(room.bitrate);
  }, [room.bitrate]);

  useEffect(() => {
    overlay.current?.configure(barrage);
  }, [barrage]);

  useEffect(() => {
    if (video.current) video.current.muted = !room.audible;
  }, [room.audible]);

  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    if (!streamerUid) return;
    // 等订阅真正建立之后再取消，避免取消先于订阅完成
    const watching = bridge
      .watch(room.roomId, streamerUid)
      .catch((error) => useDeck.getState().patchSignal(room.roomId, 'waiting', message(error)));
    return () => {
      void watching.then(() => bridge.unwatch(room.roomId)).catch(report);
    };
  }, [room.roomId, streamerUid]);

  const { setAudible, setBitrate, removeRoom, reorder, toggleFocus } = useDeck.getState();
  const { summary, feed } = room;
  const busy = feed.phase !== 'playing' && feed.phase !== 'failed' && feed.phase !== 'offline';

  const onDrop = (event: DragEvent): void => {
    const from = Number(event.dataTransfer.getData('text/plain'));
    if (Number.isInteger(from)) reorder(from, index);
  };

  // 双击画面放大或还原；点在按钮、下拉框上的双击不算
  const onDoubleClick = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest('button, select, input, a')) return;
    toggleFocus(room.roomId);
  };

  return (
    <section
      className={cls('group overflow-hidden bg-black', maximized ? 'absolute inset-0 z-10' : 'relative')}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
      onDoubleClick={onDoubleClick}
    >
      <video ref={video} className="absolute inset-0 h-full w-full object-contain" muted playsInline />
      <div ref={host} className="pointer-events-none absolute inset-0 overflow-hidden" />

      {maximized && (
        <span className="pointer-events-none absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs text-ink-200">
          已放大 · 连按两次 {index + 1}、双击画面或按 Esc 还原
        </span>
      )}

      <header
        draggable
        onDragStart={(event) => event.dataTransfer.setData('text/plain', String(index))}
        className="absolute inset-x-0 top-0 flex cursor-grab items-center gap-2 bg-linear-to-b from-black/85 to-transparent px-3 pb-8 pt-2 opacity-0 transition-opacity group-hover:opacity-100"
      >
        {summary?.avatar ? (
          <img src={summary.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" draggable={false} />
        ) : (
          <span className="block h-9 w-9 shrink-0 rounded-full bg-ink-600" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{summary?.nick ?? `房间 ${room.roomId}`}</div>
          <div className="truncate text-xs text-ink-200">{summary?.title || summary?.category}</div>
        </div>
        {summary && summary.qualities.length > 1 && (
          <select
            value={room.bitrate}
            onChange={(event) => setBitrate(room.roomId, Number(event.target.value))}
            aria-label="清晰度"
            className="no-drag cursor-pointer rounded bg-ink-800/90 px-1.5 py-1 text-xs text-ink-50 outline-none"
          >
            {summary.qualities.map((quality) => (
              <option key={quality.bitrate} value={quality.bitrate}>
                {quality.label}
              </option>
            ))}
          </select>
        )}
        <IconButton
          label={room.audible ? '关闭这个房间的声音' : '打开这个房间的声音'}
          active={room.audible}
          onClick={() => setAudible(room.roomId, !room.audible)}
        >
          {room.audible ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </IconButton>
        <IconButton label="重新加载" onClick={() => runner.current?.restart()}>
          <RotateCw size={16} />
        </IconButton>
        <IconButton label="在虎牙网页打开" onClick={() => bridge.openRoom(room.roomId).catch(report)}>
          <ExternalLink size={16} />
        </IconButton>
        <IconButton label="移除房间" onClick={() => removeRoom(room.roomId)}>
          <X size={16} />
        </IconButton>
      </header>

      {room.signal !== 'online' && (
        <span
          title={`弹幕连接：${room.signalDetail}`}
          className="absolute left-2 top-2 rounded-full bg-black/60 p-1.5 text-amber-400"
        >
          <MessagesSquare size={14} />
        </span>
      )}

      {feed.phase !== 'playing' && (
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/70 px-3 py-2 text-xs text-ink-200">
          {busy && <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-ink-600 border-t-brand" />}
          <span className="truncate">{feed.note}</span>
          {feed.cdn && <span className="ml-auto shrink-0 text-ink-400">{feed.cdn}</span>}
        </div>
      )}

      {room.audible && feed.phase === 'playing' && (
        <span className="absolute bottom-2 right-2 rounded-full bg-black/60 p-1.5 text-brand" title="这个房间正在出声">
          <Volume2 size={14} />
        </span>
      )}
    </section>
  );
}
