import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { POST_PROCESSING_LABELS, QUALITY_LABELS, STATUS_TONE, fileSize, formatDate, formatDateTime } from '../format';
import { ErrorState, Loading } from '../ui';

export function OrderDetailPage({ orderRef }: { orderRef: string }) {
  const q = useQuery({ queryKey: ['order', orderRef], queryFn: () => api.order(orderRef), refetchInterval: 30_000 });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const o = q.data;
  const cancelled = o.status === 'CANCELLED';

  return (
    <section>
      <div className="detail-head">
        <h1 className="page-title mono">#{o.orderNumber}</h1>
        <span className={`badge badge-${STATUS_TONE[o.status]}`}>{o.statusLabel.en}</span>
      </div>
      <p className="muted small">Created {formatDate(o.createdAt)} · via {o.source === 'TELEGRAM_WEB3' ? 'Telegram' : 'Website'}</p>

      <div className="card">
        <h2 className="card-title">Tracking</h2>
        <ol className="timeline">
          {o.timeline.map((step) => {
            const at = o.history.find((h) => h.status === step.status)?.at;
            return (
              <li key={step.status} className={`step step-${step.state}`}>
                <span className="dot" aria-hidden />
                <div>
                  <div className="step-label">{step.label.en}</div>
                  {at && step.state !== 'pending' ? <div className="muted small">{formatDateTime(at)}</div> : null}
                </div>
              </li>
            );
          })}
          {cancelled ? (
            <li className="step step-cancelled">
              <span className="dot" aria-hidden />
              <div>
                <div className="step-label">Cancelled</div>
                {o.history.at(-1) ? <div className="muted small">{formatDateTime(o.history.at(-1)!.at)}</div> : null}
              </div>
            </li>
          ) : null}
        </ol>
      </div>

      <div className="card">
        <h2 className="card-title">Print details</h2>
        {o.items.map((i, idx) => (
          <dl key={idx} className="kv">
            <dt>Material</dt><dd>{i.material}</dd>
            <dt>Color</dt><dd>{i.color}</dd>
            <dt>Quantity</dt><dd>{i.quantity}</dd>
            <dt>Quality</dt><dd>{QUALITY_LABELS[i.printQuality] ?? i.printQuality} · {i.layerHeight} mm</dd>
            <dt>Infill</dt><dd>{i.infillPercentage}%</dd>
            {i.postProcessing.length ? (
              <>
                <dt>Post-processing</dt>
                <dd>{i.postProcessing.map((p) => POST_PROCESSING_LABELS[p] ?? p).join(', ')}</dd>
              </>
            ) : null}
          </dl>
        ))}
      </div>

      {o.files.length ? (
        <div className="card">
          <h2 className="card-title">Files</h2>
          <ul className="files">
            {o.files.map((f, i) => (
              <li key={i}><span className="mono">{f.name}</span><span className="muted small">{fileSize(f.size)}</span></li>
            ))}
          </ul>
        </div>
      ) : null}

      {o.comment ? (
        <div className="card">
          <h2 className="card-title">Your comment</h2>
          <p className="pre">{o.comment}</p>
        </div>
      ) : null}

      <p className="muted small center">Our team reviews every model and contacts you in Telegram.</p>
    </section>
  );
}
