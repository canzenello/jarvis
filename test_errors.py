#1
employees = {"pam" 30,
             "jim": 28}

for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")



#2
if True:
print("Incorrectly indented")

#3
print(name)

#4
num = int("forty-two")

#5
def display_name():
    print(name)
    name = "John"

display_name()



try:
  print(x)
except:
  print("An exception occurred") 
  
def convert_to_integer(user_input):  
    try:  
        number = int(user_input)   
        print(f'Result of function: {number}')
    except ValueError:  
        # Handle non-integer input
        print("Error: Invalid input! Please enter a valid integer.")    

# Example usage  
convert_to_integer(50.22)
convert_to_integer("abc")  # This will trigger the ValueError