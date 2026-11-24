# DATA STRUCTURE

import doctest


class QRangeStore:
    """
    A Q-Range KV Store mapping left-inclusive, right-exclusive ranges [low, high) to values.
    Reading from the store returns the collection of values whose ranges contain the query.
    ```
    0  1  2  3  4  5  6  7  8  9
    [A      )[B)            [E)
    [C   )[D   )
           ^       ^        ^  ^
    ```
    >>> store = QRangeStore()
    >>> store[0, 3] = 'Record A'
    >>> store[3, 4] = 'Record B'
    >>> store[0, 2] = 'Record C'
    >>> store[2, 4] = 'Record D'
    >>> store[8, 9] = 'Record E'
    >>> store[2, 0] = 'Record F'
    Traceback (most recent call last):
    IndexError: Invalid Range.
    >>> store[2.1]
    ['Record A', 'Record D']
    >>> store[8]
    ['Record E']
    >>> store[5]
    Traceback (most recent call last):
    IndexError: Not found.
    >>> store[9]
    Traceback (most recent call last):
    IndexError: Not found.
    """

    def __init__(self):
        self.store = []

    def __setitem__(self, rng, value):
        try:
            (low, high) = rng
        except (TypeError, ValueError) as err:
            raise IndexError("Invalid Range: must provide a low and high value.") from err
        if not low < high:
            raise IndexError("Invalid Range.")
        self.store.append((low, high, value))

    def __getitem__(self, key):
        ret = [v for (low, high, v) in self.store if low <= key < high]
        if not ret:
            raise IndexError("Not found.")
        return ret

    def before(self, key):
        """Values in effect immediately before `key`: ranges with low < key <= high.

        This is the exact limit of `store[key - ε]` as ε → 0, without picking an ε. A range that
        ends at `key` is included and one that starts at `key` is not, which is how the simulator
        reads every agent's last committed state at time `key`, however small the timesteps get.

        >>> store = QRangeStore()
        >>> store[0, 1] = 'first'
        >>> store[1, 1.0000001] = 'tiny step'
        >>> store.before(1)
        ['first']
        >>> store.before(1.0000001)
        ['tiny step']
        >>> store.before(0)
        Traceback (most recent call last):
        IndexError: Not found.
        """
        ret = [v for (low, high, v) in self.store if low < key <= high]
        if not ret:
            raise IndexError("Not found.")
        return ret

    def __len__(self):
        return len(self.store)


if __name__ == "__main__":
    doctest.testmod()
