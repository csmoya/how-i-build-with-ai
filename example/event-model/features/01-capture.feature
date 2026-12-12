# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Capture

  Rule: Jot something down
    # LOST-1: A note can be found the moment it is saved · Searches with a result: 60 % → 75 %
    A note is a title, a text and optional tags. It is there the moment it is saved.

    @golden @adopted
    Scenario: jot.found-again
      Given An empty notebook
      When They save a note
      Then A word of its title finds it and it opens in full

    @golden @adopted
    Scenario: jot.blank
      Given An empty notebook
      When They save a note with a blank title
      Then Nothing is saved and they are told the title is required

  Rule: Add a to-do
    # FORGET-1: Due dates in one fixed format · Tasks done by their due date: 41 % → 50 %
    A to-do with an optional due date.

    @golden @adopted
    Scenario: todo.bad-date
      Given An empty task list
      When They add a task due "12/01/2026"
      Then Nothing is added and they are told the date format
