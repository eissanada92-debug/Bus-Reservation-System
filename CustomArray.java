package com.busreservation.structures;

import java.util.ArrayList;
import java.util.List;

public class CustomArray<T> {
    private Object[] elements = new Object[10];
    private int size;

    public int size() {
        return size;
    }

    public T get(int index) {
        checkIndex(index);
        return elementAt(index);
    }

    public void add(T element) {
        if (size == elements.length) {
            Object[] expanded = new Object[elements.length * 2];
            System.arraycopy(elements, 0, expanded, 0, size);
            elements = expanded;
        }
        elements[size++] = element;
    }

    public T removeAt(int index) {
        checkIndex(index);
        T removed = elementAt(index);
        int moved = size - index - 1;
        if (moved > 0) {
            System.arraycopy(elements, index + 1, elements, index, moved);
        }
        elements[--size] = null;
        return removed;
    }

    public List<T> toList() {
        List<T> result = new ArrayList<>(size);
        for (int i = 0; i < size; i++) {
            result.add(elementAt(i));
        }
        return result;
    }

    private T elementAt(int index) {
        @SuppressWarnings("unchecked")
        T element = (T) elements[index];
        return element;
    }

    private void checkIndex(int index) {
        if (index < 0 || index >= size) {
            throw new IndexOutOfBoundsException("Index: " + index + ", size: " + size);
        }
    }
}
