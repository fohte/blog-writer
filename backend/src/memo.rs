use yrs::{Any, Map, MapRef, Number, Out, ReadTxn};

pub(crate) fn next_memo_order<T: ReadTxn>(memos: &MapRef, transaction: &T) -> f64 {
    memos
        .iter(transaction)
        .filter_map(|(_, value)| MapRef::try_from(value).ok())
        .filter_map(|memo| match memo.get(transaction, "order")? {
            Out::Any(Any::Number(Number::Int(order))) => Some(order as f64),
            Out::Any(Any::Number(Number::Float(order))) if order.is_finite() => Some(order),
            _ => None,
        })
        .fold(memos.iter(transaction).count() as f64, |next, order| {
            next.max(order + 1.0)
        })
}
